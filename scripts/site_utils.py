"""Shared serialization and path rules for the static site."""

from __future__ import annotations

import hashlib
import html
import json
import posixpath
import re
from pathlib import Path
from urllib.parse import urlsplit


def escape(value):
    return html.escape(str(value), quote=True)


def encode(data):
    return json.dumps(data, ensure_ascii=False, separators=(',', ':'))


def script_data(data):
    return encode(data).replace('<', '\\u003c').replace('>', '\\u003e').replace('&', '\\u0026')


def digest(data):
    if isinstance(data, str):
        data = data.encode()
    return hashlib.sha256(data).hexdigest()[:16]


def write_json(path, data):
    payload = encode(data)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(payload, encoding='utf-8')
    return digest(payload)


def render(template, **values):
    # Only template tokens are replaced. A code example may itself contain {{TITLE}}.
    return re.sub(r'\{\{([A-Z_]+)\}\}', lambda match: str(values[match[1]]), template)


def local_file(root, relative):
    path = (root / relative).resolve()
    if not path.is_relative_to(root.resolve()):
        raise ValueError(f'内容引用超出读物目录：{relative}')
    return path


def identifier(value):
    if not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_-]*', value):
        raise ValueError(f'无效的资料或页面 ID：{value}')
    return value


def relative_url(source, target):
    return posixpath.relpath(str(target), str(Path(source).parent))


def check_link(value):
    parsed = urlsplit(value)
    if (
        parsed.scheme not in ('', 'http', 'https', 'mailto')
        or (not parsed.scheme and parsed.netloc)
        or '\\' in value
        or any(ord(c) < 32 for c in value)
    ):
        raise ValueError(f'不支持的链接：{value[:80]}')
    return parsed


def source_version(src):
    hasher = hashlib.sha256()
    for path in sorted(src.glob('*')):
        if path.suffix in {'.js', '.css'}:
            hasher.update(path.name.encode() + b'\0' + path.read_bytes())
    return hasher.hexdigest()[:16]
