"""Render the local Markdown collection into HTML, navigation and search data."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urljoin

import markdown
from lxml import html
from pygments import highlight
from pygments.formatters import HtmlFormatter
from pygments.lexers import get_lexer_by_name

from media import rewrite_assets, video_links
from sections import copy_payload, headings, search_passages, section_list
from site_utils import (
    digest,
    escape,
    identifier,
    local_file,
    relative_url,
    render,
    script_data,
    source_version,
    write_json,
)


@dataclass
class Page:
    id: str
    title: str
    source: Path
    route: str

    @property
    def public_route(self):
        return './' if self.route == 'index.html' else self.route


def templates(root):
    return {
        name.upper(): (root / 'src' / (name + '.html')).read_text(encoding='utf-8')
        for name in ('icons', 'tools', 'dialogs')
    }


def page_manifest(material, item):
    data = json.loads((material / 'reading.json').read_text(encoding='utf-8'))
    if data['id'] != item['id'] or not data['pages'] or data['kind'] != item.get('kind', data['kind']):
        raise ValueError(f'读物身份、类型或目录无效：{item["id"]}')
    pages = []
    for number, row in enumerate(data['pages']):
        key = identifier(row['id'])
        source = local_file(material, row['markdown'])
        if source.suffix != '.md' or not source.is_file() or not row['title'].strip():
            raise ValueError(f'正文或标题无效：{source}')
        pages.append(Page(key, row['title'], source, f'pages/{key}.html' if number else 'index.html'))
    if len({p.id for p in pages}) != len(pages) or len({p.source for p in pages}) != len(pages):
        raise ValueError(f'页面 ID 或正文重复：{item["id"]}')
    return data, pages


def navigation(pages, current, outline, sections, label='全部章节'):
    if len(pages) == 1:
        if not sections:
            return ''
        return '<details class="outline"><summary>目录</summary>' + section_list(sections) + '</details>'
    rows = []
    for index, page in enumerate(pages):
        active = page == current
        link = (
            f'<a href="{escape(relative_url(current.route, page.route))}"'
            + (' aria-current="page"' if active else '')
            + f'>{escape(page.title)}</a>'
        )
        key = f'rr-sections-{index}'
        button = ''
        sublist = ''
        if outline[page.id]:
            button = (
                f'<button hidden type="button" class="chapter-toggle" data-chapter="{page.id}" '
                f'aria-label="{escape(page.title)}的小节" aria-controls="{key}" '
                f'aria-expanded="{str(active).lower()}"><svg aria-hidden="true">'
                '<use href="#down"/></svg></button>'
            )
            sublist = (
                f'<div id="{key}">' + section_list(sections) + '</div>'
                if active
                else f'<div id="{key}" hidden></div>'
            )
        rows.append(
            f'<li><div class="chapter-row" data-page="{page.id}">{link}{button}</div>{sublist}</li>'
        )
    return (
        f'<details class="course-outline"><summary>{label}</summary><ol>'
        + ''.join(rows)
        + '</ol></details>'
    )


def neighbors(page, reading_order):
    position = reading_order.index(page)

    def link(offset, rel):
        if not 0 <= position + offset < len(reading_order):
            return '<span></span>'
        other = reading_order[position + offset]
        label = '← 上一篇' if offset < 0 else '下一篇 →'
        return (
            f'<a rel="{rel}" href="{escape(relative_url(page.route, other.route))}">'
            f'<small>{label}</small>{escape(other.title)}</a>'
        )

    return link(-1, 'prev'), link(1, 'next')


def highlight_examples(article):
    """Only opt-in fenced examples. Preserve literal text for search and copying."""
    for code in article.xpath('./pre[@class="syntax"]/code[starts-with(@class, "language-")]'):
        language = code.get('class').removeprefix('language-')
        lexer = get_lexer_by_name(language, stripnl=False, ensurenl=False)
        original = code.text_content()
        markup = highlight(original, lexer, HtmlFormatter(nowrap=True))
        colored = html.fragment_fromstring(f'<code>{markup}</code>')
        if colored.text_content() != original:
            raise ValueError(f'代码着色改变了原文：{language}')
        colored.attrib.update(code.attrib)
        code.getparent().replace(code, colored)


def prepare_page(page, *, material, routes, item, data, output, previous, first, toc_routes, aliases):
    text = page.source.read_text(encoding='utf-8')
    converter = markdown.Markdown(
        extensions=['extra', 'toc', 'sane_lists'], extension_configs={'toc': {'toc_depth': '2-3'}}
    )
    article = html.fragment_fromstring(
        converter.convert(text.replace('[TOC]', '')), create_parent='article'
    )
    rewrite_assets(
        article,
        source=page.source,
        route=page.route,
        routes=routes,
        material=material,
        output=output,
        previous=previous,
        interview=data.get('format') == 'interview',
    )
    highlight_examples(article)
    if not article.xpath('./h1'):
        article.insert(0, html.Element('h1'))
        article[0].text = page.title
    sections = headings(article, aliases)
    copy = copy_payload(text, sections, material, page.source, routes, item['url'])
    passages = search_passages(article, page.public_route, page.title)
    if data.get('kind') == '课程':
        video_links(article)
    for link in article.xpath('.//a[@href]'):
        if link.get('href') in toc_routes:
            link.set('href', '#reader-nav')
            link.set('data-nav', 'outline')
        if 'bilibili.com/' in link.get('href') and '?t=' in link.get('href'):
            link.set('class', 'video-time')
            link.set('target', '_blank')
            link.set('rel', 'noopener noreferrer')
    if (
        page.route == 'index.html'
        and data.get('format') == 'book'
        and first != page
        and not article.xpath('.//a[@data-nav]')
    ):
        shortcut = html.fragment_fromstring(
            f'<p class="start-reading"><a href="{escape(first.route)}">从第 1 章开始</a>'
            ' · <a data-nav="outline" href="#reader-nav">全书目录</a></p>'
        )
        article.xpath('./h1')[0].addnext(shortcut)
    body = html.tostring(article, encoding='unicode', method='html')[len('<article>') : -len('</article>')]
    return body, sections, copy, passages


def build_material(root, output, item, template, common, version, aliases):
    key = identifier(item['id'])
    material = root / 'content' / key
    data, pages = page_manifest(material, item)
    routes = {page.source: page.route for page in pages}
    legacy = {'toc', 'contents'} if data.get('format') == 'book' else set()
    order = [page for page in pages if page.id not in legacy]
    if not order:
        raise ValueError(f'资料没有可阅读的章节：{key}')
    first = next((p for p in order if re.fullmatch(r'ch\d+', p.id)), order[0])
    destination = output / 'read' / key
    (destination / 'pages').mkdir(parents=True, exist_ok=True)
    prepared = {}
    documents = []
    outline = {}
    for page in pages:
        if page.id in legacy:
            target = escape(relative_url(page.route, first.route))
            (destination / page.route).write_text(
                '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
                f'<meta http-equiv="refresh" content="0;url={target}">'
                f'<title>{escape(data["title"])}</title><a href="{target}">开始阅读</a></html>',
                encoding='utf-8',
            )
            continue
        toc_routes = {relative_url(page.route, p.route) for p in pages if p.id in legacy}
        body, sections, copy, passages = prepare_page(
            page,
            material=material,
            routes=routes,
            item=item,
            data=data,
            output=destination,
            previous=root / 'docs/read' / key,
            first=first,
            toc_routes=toc_routes,
            aliases=aliases.get(page.id),
        )
        prepared[page.id] = body, sections, copy
        documents.extend(passages)
        outline[page.id] = [[s.id, s.title, s.level] for s in sections if s.level <= 3]

    content_version = write_json(destination / 'search.json', documents)
    outline_version = write_json(destination / 'outline.json', outline) if len(order) > 1 else None
    series = data['kind'] == '文章' and len(order) > 1
    for page in order:
        body, sections, copy = prepared[page.id]
        location = Path('read') / key / page.route
        prefix = '../' if '/' in page.route else ''
        prev, nxt = neighbors(page, order)
        info = {
            'id': key,
            'book': item.get('title', data['title']),
            'page': page.id,
            'title': page.title,
            'route': page.public_route,
            'version': digest(body),
            'single': len(order) == 1,
            'outlineVersion': outline_version,
            'kind': data['kind'],
        }
        result = render(
            template,
            **common,
            TITLE=escape(page.title),
            BOOK_TITLE=escape(info['book']),
            HOME=relative_url(location, '.') + '/',
            ASSETS=relative_url(location, 'assets') + '/',
            ASSET_VERSION=version,
            CONTENT_VERSION=content_version,
            ROOT_PREFIX=prefix,
            SEARCH_FILE=prefix + 'search.json',
            SCOPE='全部文章' if series else ('整门课' if data['kind'] == '课程' else '全书'),
            PAGE_SCOPE='本篇' if series else '本章',
            NAVIGATION=navigation(order, page, outline, sections, '全部文章' if series else '全部章节'),
            BODY=body,
            PREV=prev,
            NEXT=nxt,
            MATERIAL_ID=key,
            PAGE_ID=page.id,
            PAGE_DATA=script_data(info),
            CANONICAL=escape(urljoin(item['url'], page.public_route)),
            COPY=script_data(copy),
        )
        (destination / page.route).write_text(result, encoding='utf-8')
    return documents


def build_readings(root, catalog, output=None):
    root = Path(root).resolve()
    output = output or (root / 'docs')
    version = source_version(root / 'src')
    common = templates(root)
    template = (root / 'src/reader.html').read_text(encoding='utf-8')
    legacy = root / 'data/legacy-fragments.json'
    aliases = json.loads(legacy.read_text(encoding='utf-8')) if legacy.exists() else {}
    indexes = {}
    for item in catalog:
        key = identifier(item['id'])
        manifest = root / 'content' / key / 'reading.json'
        if manifest.is_file():
            indexes[key] = build_material(
                root, output, item, template, common, version, aliases.get(key, {})
            )
        elif '/read/' in item['url']:
            raise ValueError(f'本站读物缺少 reading.json：{key}')
    return indexes
