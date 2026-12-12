"""Validate the staged site before replacing the last working build."""

import json
from collections import Counter
from urllib.parse import unquote, urlsplit

from lxml import html

from site_utils import local_file


def resolve(root, page, url):
    target = urlsplit(url)
    if target.scheme or target.netloc:
        return None, None
    path = unquote(target.path)
    if not path:
        dest = page
    elif path.startswith('/'):
        dest = local_file(root, path.lstrip('/'))
    else:
        dest = local_file(root, page.parent / path)
    if dest.is_dir():
        dest = dest / 'index.html'
    if not dest.is_file():
        raise ValueError(f'本地文件缺失：{page.relative_to(root)} → {url}')
    return dest, unquote(target.fragment)


def validate(root, catalog, indexes):
    ids = {}
    links = []
    images = 0
    pages = {}
    for file in sorted(root.rglob('*.html')):
        doc = html.fromstring(file.read_text(encoding='utf-8'))
        counts = Counter(doc.xpath('//@id'))
        duplicates = [key for key, count in counts.items() if count > 1]
        if duplicates:
            raise ValueError(f'重复锚点：{file.name} {duplicates[:3]}')
        ids[file] = set(counts)
        for link in doc.xpath('//a/@href|//img/@src|//link[not(@rel="canonical")]/@href|//script/@src'):
            target, fragment = resolve(root, file, link)
            if target and fragment:
                links.append((target, fragment))
        article = doc.xpath('//article[@data-material-id]')
        if not article:
            continue
        if len(article[0].xpath('./h1')) != 1:
            raise ValueError(f'应有一个正文主标题：{file.name}')
        info = json.loads(doc.get_element_by_id('page-data').text)
        key = info['id']
        if info.get('external'):
            continue
        for image in article[0].xpath('.//img'):
            images += 1
            src = image.get('src')
            if not src.endswith('.svg') and not (image.get('width') and image.get('height')):
                raise ValueError(f'图片尺寸缺失：{src}')
        pages.setdefault(key, set()).add(info['route'])
    for item in catalog:
        key = item['id']
        if not indexes.get(key):
            raise ValueError(f'搜索索引为空：{key}')
        if not item['local']:
            continue
        home = root / 'read' / key / 'index.html'
        expected = pages[key]
        if {r['route'].split('#')[0] for r in indexes[key]} != expected:
            raise ValueError(f'页面与搜索索引不一致：{key}')
        for row in indexes[key]:
            target, fragment = resolve(root, home, row['route'])
            if not target or target not in ids:
                raise ValueError(f'搜索目标无效：{row["route"]}')
            if fragment:
                links.append((target, fragment))
    for target, anchor in links:
        if anchor not in ids.get(target, set()):
            raise ValueError(f'锚点缺失：{target.relative_to(root)}#{anchor}')
    return {'pages': sum(map(len, pages.values())), 'images': images, 'checked_fragments': len(links)}
