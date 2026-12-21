"""Build compact chapter manifests and an optional reader for independently published books."""

from __future__ import annotations

import re
from pathlib import PurePosixPath
from urllib.parse import unquote

from readings import templates
from site_utils import digest, escape, render, script_data, write_json


def section_order(page):
    path = PurePosixPath(unquote(page[0]))
    special = {'introduction': 0, 'references': 2, 'homework': 3}
    return (
        special.get(path.stem, 1),
        [(0, int(s)) if s.isdigit() else (1, s) for s in re.split(r'([0-9]+)', path.stem)],
    )


def chapter_groups(rows):
    """Group the three existing source layouts without depending on their display templates."""
    groups = {}
    names = {r['route'].split('#')[-1]: r['title'] for r in rows if r['route'].startswith('contents.html#')}
    for row in rows:
        route = row['route']
        if '#' in route:
            continue
        path = PurePosixPath(unquote(route))
        if not route.endswith('.html') or '?' in route or path.is_absolute() or '..' in path.parts:
            raise ValueError(f'原站页面路径无效：{route}')
        parent = path.parent
        if parent.name == 'sections':
            parent = parent.parent
        if len(path.parts) == 1:
            key, title = route, row['title']
        elif parent.parent.name == 'chapters' and parent.name.isdigit():
            number = str(int(parent.name))
            key, title = str(parent), names.get(number, f'第 {number} 章')
        else:
            key, title = str(parent), row.get('chapter') or parent.name.replace('-', ' ', 1)
        group = groups.setdefault(key, {'id': digest(key), 'title': title, 'pages': []})
        if path.stem == 'introduction' and re.match(r'^(第\s*\d+\s*章|附录)', row['title']):
            group['title'] = row['title']
        group['pages'].append([route, row['title']])
    for group in groups.values():
        group['pages'].sort(key=section_order)
    return list(groups.values())


def build_companion(root, output, item, rows, version):
    key = item['id']
    directory = output / 'read' / key
    groups = chapter_groups(rows)
    if not groups:
        raise ValueError(f'没有可读页面：{key}')
    routes = [route for group in groups for route, _ in group['pages']]
    if len(set(routes)) != len(routes):
        raise ValueError(f'原站页面路径重复：{key}')
    outline_version = write_json(directory / 'outline.json', groups)
    info = {
        'external': True,
        'id': key,
        'book': item['title'],
        'kind': item['kind'],
        'source': item['url'],
        'reader': f'read/{key}/',
        'outlineVersion': outline_version,
        'version': item['search'].split('=')[-1],
        'single': False,
    }
    title = escape(item['title'])
    original = escape(item['url'])
    template = (root / 'src/reader.html').read_text(encoding='utf-8')
    page = render(
        template,
        **templates(root),
        TITLE=title,
        CANONICAL=original,
        HOME='../../',
        ASSETS='../../assets/',
        ASSET_VERSION=version,
        CONTENT_VERSION=info['version'],
        ROOT_PREFIX='',
        BOOK_TITLE=title,
        SCOPE='整门课' if item['kind'] == '课程' else '全书',
        PAGE_SCOPE='本章',
        NAVIGATION='<details class="course-outline"><summary>全部章节</summary><ol></ol></details>',
        MATERIAL_ID=key,
        PAGE_ID='',
        PAGE_DATA=script_data(info),
        PREV='',
        NEXT='',
        COPY='',
        SEARCH_FILE='../../' + item['search'].split('?')[0],
        BODY=f'<h1>{title}</h1><p><a href="{original}" id="original-page">在原站阅读 ↗</a></p>'
        '<p id="source-status" role="status"></p>',
    )
    (directory / 'index.html').write_text(page, encoding='utf-8')
    return len(routes)
