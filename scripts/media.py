"""Copy public resources and create small, dimensioned reading previews."""

from __future__ import annotations

import re
import shutil
from urllib.parse import unquote

from lxml import etree
from PIL import Image, ImageOps

from site_utils import check_link, digest, local_file, relative_url

PUBLIC_IMAGES = {'.jpg', '.jpeg', '.png', '.gif', '.webp', '.svg'}
ALLOWED_TAGS = {
    'h1',
    'h2',
    'h3',
    'h4',
    'h5',
    'h6',
    'p',
    'div',
    'span',
    'a',
    'em',
    'strong',
    'i',
    'b',
    'u',
    'del',
    's',
    'blockquote',
    'pre',
    'code',
    'table',
    'thead',
    'tbody',
    'tfoot',
    'tr',
    'td',
    'th',
    'ol',
    'ul',
    'li',
    'hr',
    'br',
    'img',
    'sub',
    'sup',
    'abbr',
    'dl',
    'dt',
    'dd',
    'mark',
    'kbd',
    'samp',
    'small',
    'figure',
    'figcaption',
    'details',
    'summary',
    'cite',
    'q',
    'time',
}
ALLOWED_ATTRS = {
    'id',
    'class',
    'title',
    'hidden',
    'href',
    'src',
    'alt',
    'width',
    'height',
    'start',
    'lang',
    'dir',
    'scope',
    'colspan',
    'rowspan',
    'datetime',
    'open',
    'style',
}


def check_markup(article, source):
    for node in article.iterdescendants():
        if not isinstance(node.tag, str):
            continue
        if 'hidden' in node.attrib and (node.text_content().strip() or len(node)):
            raise ValueError(f'请移除隐藏的正文，保留空锚点：{source}')
        if node.tag not in ALLOWED_TAGS or set(node.attrib) - ALLOWED_ATTRS:
            raise ValueError(f'正文含未批准的标签或属性：{source} <{node.tag}> {list(node.attrib)}')
        if 'style' in node.attrib and not re.fullmatch(
            r'\s*(text-align:\s*(left|center|right)|text-decoration:\s*overline);?\s*', node.get('style')
        ):
            raise ValueError(f'正文样式需核对：{source}')
        if 'src' in node.attrib and node.tag != 'img':
            raise ValueError(f'正文资源需核对：{source}')


def image_preview(path, output, previous):
    """Keep the original for zoom/copy. Reuse only previews of the exact same source."""
    if path.suffix.lower() == '.svg':
        return None, None
    with Image.open(path) as image:
        w, h = image.size
        if image.getexif().get(274, 1) in (5, 6, 7, 8):
            w, h = h, w
        if w <= 1100 or path.stat().st_size < 80_000 or getattr(image, 'is_animated', False):
            return (w, h), None
        filename = 'previews/' + digest(path.read_bytes() + b'webp-960-q88-v1') + '.webp'
        dest = output / filename
        dest.parent.mkdir(exist_ok=True)
        if (previous / filename).is_file():
            shutil.copy2(previous / filename, dest)
        else:
            resized = ImageOps.exif_transpose(image)
            resized.thumbnail((960, 1920), Image.Resampling.LANCZOS)
            resized.save(dest, 'WEBP', quality=88, method=4)
        if dest.stat().st_size > path.stat().st_size * 0.85:
            dest.unlink()
            return (w, h), None
        return (w, h), filename


def rewrite_assets(article, *, source, route, routes, material, output, previous, interview):
    """Resolve Markdown-relative files before moving the page to its public route."""
    # Source mapping comments belong in the Markdown, not in every reader DOM.
    etree.strip_tags(article, etree.Comment)
    check_markup(article, source)
    images = []
    copied = set()
    for node in article.xpath('.//*[@src or @href]'):
        attr = 'src' if node.tag == 'img' else 'href'
        value = node.get(attr, '')
        parsed = check_link(value)
        if parsed.scheme or not parsed.path or parsed.path.startswith('/'):
            if attr == 'src':
                raise ValueError(f'图片需放在读物 assets 目录：{source} {value}')
            continue
        target = local_file(material, source.parent / unquote(parsed.path))
        if attr == 'href' and target in routes:
            destination = routes[target]
        elif (
            target.is_relative_to(material / 'assets')
            and target.is_file()
            and target.suffix.lower() in PUBLIC_IMAGES
        ):
            if interview:
                raise ValueError('访谈正文保持纯文字')
            destination = target.relative_to(material).as_posix()
            if target not in copied:
                dest = output / destination
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, dest)
                copied.add(target)
            if attr == 'src':
                images.append((node, target))
        else:
            raise ValueError(f'本地链接没有对应的阅读页或资源：{source} {value}')
        node.set(attr, parsed._replace(path=relative_url(route, destination)).geturl())

    # An illustration after a full page of prose can be well below the viewport
    # even if it is the first image. Keep opening figures and covers eager.
    first_is_distant = (
        bool(images) and sum(len(text.strip()) for text in images[0][0].xpath('preceding::text()')) > 900
    )
    for index, (image, target) in enumerate(images):
        link = image.getparent()
        original = image.get('src')
        if link.tag != 'a':
            link = etree.Element('a', href=original)
            image.addprevious(link)
            link.tail, image.tail = image.tail, None
            link.append(image)
        if link.get('href') == original:
            link.set('class', 'image-link')
        size, preview = image_preview(target, output, previous)
        if size:
            image.set('width', str(size[0]))
            image.set('height', str(size[1]))
        if preview:
            image.set('src', relative_url(route, preview))
        if index or first_is_distant:
            image.set('loading', 'lazy')
        image.set('decoding', 'async')
        caption = link.getparent().getnext()
        if caption is not None and caption.tag == 'p' and re.match(r'图\s*\d', caption.text_content()):
            caption.set('class', 'illustration-caption')
            if re.fullmatch(r'图\s*\d+(?:\.\d+)*', image.get('alt', '')):
                label = caption.text_content().strip().split('。', 1)[0].strip()
                image.set('alt', label[:120])
        if not image.get('alt'):
            raise ValueError(f'图片缺少替代文本：{source} {target.name}')


# Some early lectures use MM:SS or HH:MM. Accept a two-part time only when
# the surrounding footage interval resolves the ambiguity.
CLOCK = r'\d+:[0-5]\d(?::[0-5]\d)?'
INTERVAL = re.compile(rf'^原片\s*({CLOCK})\s*[–—-]\s*({CLOCK})')
FRAME = re.compile(rf'^图\s*\d+[：:]\s*(?:大?约\s*)?({CLOCK})')


def seconds(value):
    total = 0
    for field in value.split(':'):
        total = total * 60 + int(field)
    return total


def frame_seconds(caption, start, end):
    mark = FRAME.match(caption)
    if not mark:
        return None
    raw = mark[1]
    candidates = {seconds(raw)}
    if raw.count(':') == 1:
        candidates.add(seconds(raw) * 60)
    valid = [n for n in candidates if max(0, start - 30) <= n <= end + 30]
    return valid[0] if len(valid) == 1 else None


def video_links(article):
    urls = article.xpath('.//a[normalize-space(.)="原视频"]/@href')
    if not urls or not re.fullmatch(r'https://www\.bilibili\.com/video/BV[a-zA-Z0-9]+/?', urls[0]):
        return

    def add(parent, label, time):
        link = etree.SubElement(parent, 'a', href=f'{urls[0]}?t={time}')
        link.text = label
        return link

    interval = None
    for paragraph in article.xpath('./p'):
        text = paragraph.text_content().strip()
        match = INTERVAL.match(text)
        if match:
            interval = seconds(match[1]), seconds(match[2])
            if not paragraph.xpath('.//a'):
                node = paragraph.find('em')
                if node is None:
                    node = paragraph
                node.text = None
                add(node, text, interval[0])
        elif interval and paragraph.get('class') == 'illustration-caption':
            frame = frame_seconds(text, *interval)
            if frame is None:
                link = add(paragraph, '回看本节', interval[0])
            else:
                link = add(paragraph, '回看此处', frame)
            link.set('data-ignore', '')
            previous = paragraph.getprevious()
            image = previous.find('.//a[@class="image-link"]') if previous is not None else None
            if image is not None:
                image.set('data-video', link.get('href'))
                image.set('data-replay', link.text)
