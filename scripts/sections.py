"""Derive navigation, search passages and copy ranges from the same rendered headings."""

from __future__ import annotations

import re
from dataclasses import dataclass
from urllib.parse import unquote, urljoin

from lxml import etree

from site_utils import check_link, digest, escape, local_file

HEADING = re.compile(r'^ {0,3}(#{1,6})\s+')
FENCE = re.compile(r'^ {0,3}(`{3,}|~{3,})')
NOTE = re.compile(r'^ {0,3}\[\^([^\]\s]+)\]:\s*')
HIDDEN = re.compile(r'^ {0,3}<(div|span|a)\b(?=[^>]*\shidden(?:\s|=|>))[^>]*>\s*</\1>\s*$', re.IGNORECASE)
HEADING_NAMES = ('h2', 'h3', 'h4', 'h5', 'h6')


@dataclass
class Heading:
    level: int
    id: str
    title: str


def normalize(text):
    return ' '.join(text.replace('\u200b', '').split())


def headings(article, aliases=None):
    result = []
    seen = set()
    parents = {}
    for node in article:
        if node.tag not in HEADING_NAMES:
            continue
        level = int(node.tag[1])
        original = node.get('id')
        label = normalize(node.text_content())
        # Python-Markdown assigns order-dependent IDs to Chinese-only titles.
        if re.fullmatch(r'_\d+', original):
            base = 's-' + digest('/'.join([parents[k] for k in sorted(parents) if k < level] + [label]))
            key = base
            i = 1
            while key in seen:
                i += 1
                key = f'{base}-{i}'
            node.set('id', key)
        else:
            key = original
        # Preserve only the aliases previously published for this heading. A new heading
        # must never take ownership of an old link just because it moved into that slot.
        if legacy := (aliases or {}).get(key):
            if not re.fullmatch(r'_\d+', legacy):
                raise ValueError(f'旧小节锚点无效：{legacy}')
            alias = etree.SubElement(node, 'span', id=legacy)
            alias.set('class', 'legacy-anchor')
            alias.set('aria-hidden', 'true')
        parents = {k: v for k, v in parents.items() if k < level}
        parents[level] = label
        seen.add(key)
        result.append(Heading(level, key, label))
    return result


def section_list(rows):
    """Render the two useful levels of the current chapter without duplicating other chapters."""
    groups = []
    for row in rows:
        if row.level == 2 or not groups:
            groups.append([row, []])
        elif row.level == 3:
            groups[-1][1].append(row)

    def link(h):
        key = escape(h.id)
        return f'<a href="#{key}" data-section-id="{key}">{escape(h.title)}</a>'

    def item(group):
        title, children = group
        inner = ''.join(f'<li>{link(h)}</li>' for h in children)
        nested = f'<ul>{inner}</ul>' if inner else ''
        return f'<li>{link(title)}{nested}</li>'

    return '<ul class="chapter-sections">' + ''.join(map(item, groups)) + '</ul>' if groups else ''


def search_passages(article, route, title):
    """Index each text run once, including lower-level headings absent from the sidebar."""
    rows = []
    label = title
    fragment = ''
    parts = []

    def flush():
        text = normalize(' '.join(parts))
        row = {'route': route + fragment, 'title': label, 'text': text}
        if fragment:
            row['chapter'] = title
        rows.append(row)

    for node in article:
        if node.tag in HEADING_NAMES:
            flush()
            parts.clear()
            fragment = '#' + node.get('id')
            label = normalize(node.text_content())
        elif isinstance(node.tag, str) and node.tag != 'h1' and 'hidden' not in node.attrib:
            if node.get('class') == 'footnote':
                for note in node.xpath('./ol/li[@id]'):
                    flush()
                    parts.clear()
                    fragment = '#' + note.get('id')
                    label = '脚注'
                    parts.append(note.text_content().rstrip('↩ '))
            else:
                parts.append(node.text_content())
    flush()
    return rows


def copy_payload(text, rendered, material, source, routes, base_url):
    """Store each source fragment once. Assemble nested ranges on demand in the browser."""

    def absolute(match):
        parsed = check_link(match[1])
        if parsed.scheme or parsed.netloc or not parsed.path or parsed.path.startswith('/'):
            return match[0]
        target = local_file(material, source.parent / unquote(parsed.path))
        path = routes.get(target, target.relative_to(material).as_posix())
        return '](' + urljoin(base_url, parsed._replace(path=path).geturl()) + ')'

    def clean(line):
        if HIDDEN.match(line) or re.match(r'^ {0,3}\{:\s.*\}\s*$', line):
            return ''
        line = re.sub(r'\s*\{#[^}]+\}(?=\s*$)', '', line).rstrip('\n') + '\n'
        if '<!-- SOURCE ' in line:
            # Strip editorial markers without merging two consecutive list items.
            line = re.sub(r'<!-- SOURCE .*? -->', '', line).rstrip()
            if not line:
                return ''
            line += '\n'
        return re.sub(r'\]\(([^\s)]+)\)', absolute, line)

    chunks = []
    notes = {}
    lines = text.splitlines(keepends=True)
    current = None
    fence = None
    position = 0
    while position < len(lines):
        line = lines[position]
        position += 1
        marker = FENCE.match(line)
        nested_item = re.match(r'^\s+(?:[-*+]|\d+[.)])\s+', line)
        indented_code = line.startswith(('    ', '\t')) and not nested_item
        literal = bool(fence or marker or indented_code)
        if marker:
            symbol = marker[1]
            if not fence:
                fence = symbol
            elif symbol[0] == fence[0] and len(symbol) >= len(fence) and not line[marker.end() :].strip():
                fence = None
        if not literal:
            if note := NOTE.match(line):
                definition = clean(line)
                while position < len(lines):
                    extra = lines[position]
                    if extra.strip() and not extra.startswith(('    ', '\t')):
                        break
                    definition += extra
                    position += 1
                notes[note[1]] = definition.strip()
                if current:
                    current['lines'].append('\n')
                continue
            if heading := HEADING.match(line):
                level = len(heading[1])
                if level == 1:
                    current = None
                    continue
                if len(chunks) >= len(rendered) or rendered[len(chunks)].level != level:
                    raise ValueError(f'小节来源与页面标题不一致：{source}:{position}')
                current = {'id': rendered[len(chunks)].id, 'level': level, 'lines': [], 'refs': []}
                chunks.append(current)
            line = clean(line)
            if current:
                current['refs'].extend(re.findall(r'(?<!\\)\[\^([^]\s]+)\]', line))
        if current:
            current['lines'].append(line)

    if len(chunks) != len(rendered):
        raise ValueError(f'小节来源与页面标题不一致：{source}')
    for chunk in chunks:
        chunk['text'] = ''.join(chunk.pop('lines')).strip()
        refs = list(dict.fromkeys(ref for ref in chunk.pop('refs') if ref in notes))
        if refs:
            chunk['refs'] = refs
    return {'chunks': chunks, 'notes': notes}
