"""Build and check a complete site before swapping it into docs/."""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import unquote, urljoin, urlsplit

from lxml import html

from companion import build_companion
from readings import build_readings, templates
from search_index import build_filter
from sections import normalize
from site_utils import (
    digest,
    encode,
    escape,
    identifier,
    render,
    script_data,
    source_version,
    write_json,
)
from validate import validate

ROOT = Path(__file__).resolve().parents[1]


def validate_catalog(catalog):
    if not catalog:
        raise ValueError('资料目录为空')
    for field in ('id', 'url', 'cover'):
        if len({row[field] for row in catalog}) != len(catalog):
            raise ValueError(f'资料目录 {field} 重复')
    for item in catalog:
        key = identifier(item['id'])
        url = urlsplit(item['url'])
        if (
            url.scheme != 'https'
            or not url.netloc
            or not item['url'].endswith('/')
            or url.fragment
            or url.query
            or url.username
            or url.password
            or not urljoin(item['url'], item['searchPath']).startswith(item['url'])
        ):
            raise ValueError(f'资料或索引地址无效：{key}')
        if (
            not re.fullmatch(r'[a-zA-Z0-9_-]+\.svg', item['cover'])
            or item['cover'] == 'mark.svg'
            or not item['title'].strip()
            or item['kind'] not in ('文章', '书籍', '课程')
        ):
            raise ValueError(f'资料标题、类型或封面无效：{key}')


def fetch_index(item):
    url = urljoin(item['url'], item['searchPath'])
    try:
        response = subprocess.run(
            [
                'curl',
                '--compressed',
                '--fail',
                '--silent',
                '--show-error',
                '--retry',
                '2',
                '--max-time',
                '60',
                url,
            ],
            check=True,
            capture_output=True,
        )
        return json.loads(response.stdout)
    except (ValueError, subprocess.CalledProcessError) as exc:
        raise RuntimeError(f'刷新《{item["title"]}》索引失败：{url}') from exc


def plain(markup):
    if not markup.strip():
        return ''
    return normalize(html.fragment_fromstring(markup, create_parent='div').text_content())


def external_rows(item, data):
    """Preserve source fragments and reject locations escaping the catalog entry."""
    rows = []
    is_plain = isinstance(data, list)
    for entry in data if is_plain else data['docs']:
        route = entry.get('route') or entry.get('location') or './'
        url = urljoin(item['url'], route)
        if (
            not url.startswith(item['url'])
            or '\\' in route
            or '..' in unquote(urlsplit(url).path).split('/')
        ):
            raise ValueError(f'外站索引地址超出资料范围：{item["id"]} {route}')
        text = entry.get('text', '')
        row = {
            'route': url[len(item['url']) :] or './',
            'title': normalize(entry['title']) if is_plain else plain(entry['title']),
            'text': normalize(text) if is_plain else plain(text),
        }
        if entry.get('lessonTitle'):
            row['chapter'] = f'第 {entry["lesson"]} 课 · {entry["lessonTitle"]}'
        rows.append(row)
    if not rows or not any(r['text'] for r in rows):
        raise ValueError(f'外站索引为空：{item["id"]}')
    return rows


def cover_svg(item):
    style = item.get('coverStyle', {})
    paper = style.get('paper', '#e8e2d5')
    ink = style.get('ink', '#474b3e')
    labels = style.get('lines', [item['title'][:6], item['title'][6:12] or item['kind']])
    if len(labels) != 2 or not all(re.fullmatch('#[0-9a-fA-F]{6}', c) for c in (paper, ink)):
        raise ValueError(f'封面设置无效：{item["id"]}')
    motifs = {
        'tree': '<path d="M50 130h46m0 0v25m0-25h46m-46 25h46"/>'
        '<rect x="35" y="120" width="15" height="20" rx="2"/>'
        '<rect x="142" y="120" width="15" height="20" rx="2"/>'
        '<rect x="142" y="145" width="15" height="20" rx="2"/>',
        'circles': '<circle cx="73" cy="142" r="25"/><circle cx="119" cy="142" r="25"/><path d="M49 177h94"/>',
        'grid': '<rect x="42" y="125" width="108" height="47" rx="2"/><path d="M78 125v47m36-47v47M42 149h108"/>',
        'lines': '<path d="M40 126h108m-108 15h82m-82 15h100m-100 15h67"/>',
    }
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="192" height="250" viewBox="0 0 192 250">
<rect width="192" height="250" fill="{paper}"/><path d="M10 0v250" stroke="{ink}" opacity=".14"/>
<g fill="{ink}" font-family="Songti SC,STSong,serif" font-size="22">
<text x="26" y="55">{escape(labels[0])}</text><text x="26" y="88">{escape(labels[1])}</text></g>
<g stroke="{ink}" fill="none" stroke-width="1.2" opacity=".65">{motifs[style.get('motif', 'lines')]}</g>
<g fill="{ink}" font-family="Arial,sans-serif"><text x="26" y="206" font-size="11">{escape(style.get('caption', ''))}</text>
<text x="26" y="226" font-size="8" letter-spacing=".65">{escape(style.get('footer', ''))}</text></g></svg>'''


def series_contents(item, rows):
    if not item.get('subcategory'):
        return ''
    if not item.get('category') or not item['local']:
        raise ValueError(f'子分类需要上级分类和本站目录：{item["id"]}')
    pages = [row for row in rows if '#' not in row['route']]
    links = ''.join(
        f'<li><a href="{escape(urljoin(item["base"], page["route"]))}">{escape(page["title"])}</a></li>'
        for page in pages
    )
    return (
        f'<details class="series" data-category="{escape(item["category"])}">'
        f'<summary>{escape(item["subcategory"])} · {len(pages)} 篇</summary>'
        f'<ol>{links}</ol></details>'
    )


def card(item, position, rows):
    loading = ' loading="lazy"' if position >= 3 else ''
    home = escape(item['base'])
    title = escape(item['title'])
    return f'''<article class="collection" data-id="{item['id']}">
  <a class="book-link" href="{home}">
    <img src="assets/{escape(item['cover'])}" width="96" height="125" alt="" decoding="async"{loading}>
    <div class="collection-content">
      <p class="collection-meta">{escape(item['kind'])} · {escape(item['detail'])}</p>
      <h3>{title}</h3>
      <p class="collection-description">{escape(item['description'])}</p>
      <p class="reading-spot" hidden></p>
    </div>
    <span class="read-link">开始阅读<svg aria-hidden="true"><use href="#go"/></svg></span>
  </a>
{series_contents(item, rows)}
</article>'''


def build_assets(src, output, version):
    assets = output / 'assets'
    assets.mkdir()
    for path in sorted(src.iterdir()):
        if path.suffix not in ('.css', '.js', '.svg'):
            continue
        if path.suffix == '.js':
            # Version transitive module imports too, including lazy imports.
            code = re.sub(
                r"""((?:from\s+|import\s*\(\s*)['"]\./[\w-]+\.js)(['"])""",
                rf'\1?v={version}\2',
                path.read_text(encoding='utf-8'),
            )
            (assets / path.name).write_text(code, encoding='utf-8')
        else:
            shutil.copyfile(path, assets / path.name)
    (output / '.nojekyll').touch()
    (output / '404.html').write_text(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<title>没有找到这页 · 阅读室</title><link rel="stylesheet" href="/assets/theme.css">'
        '<main style="margin:12vh auto;max-width:40rem;padding:2rem">'
        '<h1>这页暂时不在书架上</h1><p><a href="/">回到阅读室</a></p></main></html>',
        encoding='utf-8',
    )


def collect_indexes(root, output, catalog, sync, pending):
    indexes = build_readings(root, catalog, output)
    headers = []
    sources = {}
    previous = root / 'maintenance/build.json'
    history = {}
    if not sync and previous.is_file():
        history = json.loads(previous.read_text(encoding='utf-8')).get('external_sources', {})
    for item in catalog:
        key = item['id']
        local = key in indexes
        item['local'] = local
        item['reader'] = f'read/{key}/'
        item['base'] = item['reader'] if local else item['url']
        if local:
            path = f'read/{key}/search.json'
            count = sum('#' not in row['route'] for row in indexes[key])
            item['detail'] = item['detail'].replace('{lessons}', str(count))
        else:
            path = f'assets/search/{key}.json'
            cache = root / 'maintenance' / f'{key}-search-source.json'
            url = urljoin(item['url'], item['searchPath'])
            prior = history.get(key, {})
            if sync or not cache.exists() or prior.get('url', url) != url:
                data = fetch_index(item)
                pending[cache] = encode(data)
                fingerprint = digest(pending[cache])
                timestamp = datetime.now(UTC).replace(microsecond=0).isoformat()
            else:
                data = json.loads(cache.read_text(encoding='utf-8'))
                fingerprint = digest(encode(data))
                # A copied snapshot's modification time is not evidence of a successful refresh.
                timestamp = prior.get('snapshot_at') if prior.get('digest') == fingerprint else None
            indexes[key] = external_rows(item, data)
            write_json(output / path, indexes[key])
            sources[key] = {
                'url': url,
                'snapshot_at': timestamp,
                'digest': fingerprint,
                'rows': len(indexes[key]),
            }

        item['search'] = path + '?v=' + digest((output / path).read_bytes())
        for row in indexes[key]:
            headers.append([key, row['route'], row['title'], row.get('chapter', '')])
    # The homepage and other readers share metadata, never editorial/source identifiers.
    public = [
        {
            k: item[k]
            for k in (
                'id',
                'title',
                'kind',
                'category',
                'subcategory',
                'subtitle',
                'aliases',
                'topics',
                'url',
                'base',
                'local',
                'search',
                'reader',
            )
            if k in item
        }
        for item in catalog
    ]
    write_json(output / 'assets/catalog.json', public)
    # An update to a single source changes the URL even if its headings did not change.
    version = write_json(
        output / 'assets/search-index.json',
        {
            'versions': [item['search'] for item in public],
            'headings': headers,
            'filter': build_filter(output, public, indexes),
        },
    )
    return indexes, public, version, sources


def generate(root, output, sync, pending):
    src = root / 'src'
    catalog = json.loads((root / 'data/library.json').read_text(encoding='utf-8'))
    validate_catalog(catalog)
    version = source_version(src)
    build_assets(src, output, version)
    indexes, public, content_version, sources = collect_indexes(root, output, catalog, sync, pending)
    for item in catalog:
        (output / 'assets' / item['cover']).write_text(cover_svg(item), encoding='utf-8')
    options = ''.join(f'<option value="{item["id"]}">{escape(item["title"])}</option>' for item in catalog)
    categories = dict.fromkeys(item['category'] for item in catalog if item.get('category'))
    home = render(
        (src / 'page.html').read_text(encoding='utf-8'),
        **templates(root),
        ASSET_VERSION=version,
        CONTENT_VERSION=content_version,
        DATA=script_data(public),
        TOTAL=len(catalog),
        OPTIONS=options,
        CATEGORIES=''.join(
            f'<button type="button" data-filter="{escape(name)}" aria-pressed="false">{escape(name)}</button>'
            for name in categories
        ),
        COLLECTIONS='\n'.join(
            card(item, index, indexes[item['id']]) for index, item in enumerate(catalog)
        ),
    )
    (output / 'index.html').write_text(home, encoding='utf-8')
    external_count = sum(
        build_companion(root, output, item, indexes[item['id']], version)
        for item in public
        if not item['local']
    )
    checks = validate(output, catalog, indexes)
    checks['external_pages'] = external_count
    counts = {key: len(rows) for key, rows in indexes.items()}
    return {
        'collections': len(catalog),
        'search_documents': sum(counts.values()),
        'documents_by_collection': counts,
        'external_sources': sources,
        'checks': checks,
    }


def clean_tracked_outputs(root):
    def paths(*args):
        result = subprocess.run(
            ['git', *args, '-z', '--', 'docs/'], check=True, cwd=root, capture_output=True
        )
        return {name.removeprefix('docs/') for name in result.stdout.decode().split('\0') if name}

    return paths('ls-files') - paths('diff', '--name-only', 'HEAD')


def replace_site(root, stage, pending):
    """Refuse to discard unrelated files. Roll back a failed filesystem swap."""
    docs = root / 'docs'
    manifest = root / 'maintenance/generated.json'
    hashes = {
        f.relative_to(stage).as_posix(): digest(f.read_bytes())
        for f in sorted(stage.rglob('*'))
        if f.is_file()
    }
    old = json.loads(manifest.read_text(encoding='utf-8')) if manifest.exists() else {}
    tracked = None
    if docs.is_symlink():
        raise ValueError('发布目录不能是符号链接')
    for path in docs.rglob('*'):
        name = path.relative_to(docs).as_posix()
        if path.is_symlink():
            raise ValueError(f'发布目录中存在符号链接：{name}')
        if not path.is_file():
            continue
        current = digest(path.read_bytes())
        if current in (hashes.get(name), old.get(name)):
            continue
        # First build after a checkout may lack the local manifest. Only trust
        # unchanged, tracked output in that case. An unrelated file must survive.
        if tracked is None:
            tracked = clean_tracked_outputs(root) if (root / '.git').exists() else set()
        if name not in tracked:
            raise ValueError(f'发布目录存在未登记或已手改的文件，请保留并核对：{name}')
    pending[manifest] = json.dumps(hashes, ensure_ascii=False, indent=2) + '\n'
    for index, text in enumerate(pending.values()):
        (stage.parent / f'next-{index}').write_text(text, encoding='utf-8')
    backup = stage.parent / 'previous'
    restored = []
    if docs.exists():
        docs.rename(backup)
    try:
        stage.rename(docs)
        for index, dest in enumerate(pending):
            dest.parent.mkdir(parents=True, exist_ok=True)
            previous = stage.parent / f'prev-{index}'
            if dest.exists():
                dest.rename(previous)
            restored.append((dest, previous))
            (stage.parent / f'next-{index}').rename(dest)
    except BaseException:
        for dest, previous in reversed(restored):
            if previous.exists():
                previous.replace(dest)
            else:
                dest.unlink(missing_ok=True)
        if docs.exists():
            docs.rename(stage)
        if backup.exists():
            backup.rename(docs)
        raise


def build(sync=False, root=ROOT, verify=None):
    root = Path(root).resolve()
    with tempfile.TemporaryDirectory(dir=root, prefix='.build-') as name:
        stage = Path(name) / 'docs'
        stage.mkdir()
        pending = {}
        report = generate(root, stage, sync, pending)
        if verify is not None:
            verify(stage)
        pending[root / 'maintenance/build.json'] = json.dumps(report, ensure_ascii=False, indent=2) + '\n'
        replace_site(root, stage, pending)
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--sync-search', action='store_true', help='Refresh external search indexes')
    print(json.dumps(build(parser.parse_args().sync_search), ensure_ascii=False, indent=2))
