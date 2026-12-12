"""Compact candidate filter for the large full-text collections.

Each bit represents three adjacent characters somewhere in a block.
Hash collisions can only add candidates. The browser always performs the
actual substring match and ranking against unmodified passages.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

from site_utils import encode, write_json

BLOCK_BYTES = 160_000
BUCKETS = 128
BYTES_PER_BLOCK = 256


def blocks(rows):
    block = []
    size = 0
    for row in rows:
        length = len(encode(row).encode('utf-8'))
        if block and size + length > BLOCK_BYTES:
            yield block
            block, size = [], 0
        block.append(row)
        size += length
    if block:
        yield block


def trigram_hash(a, b, c):
    # The low bits match the browser's unsigned 32-bit hash. Both sizes are powers of two.
    return ((ord(a) * 73856093) ^ (ord(b) * 19349663) ^ (ord(c) * 83492791)) % (
        BUCKETS * BYTES_PER_BLOCK * 8
    )


def add_filter(shards, rows):
    start = len(shards[0])
    for shard in shards:
        shard.extend(bytes(BYTES_PER_BLOCK))
    triples = set()
    for row in rows:
        for field in ('title', 'chapter', 'text'):
            text = row.get(field, '').lower()
            triples.update(zip(text, text[1:], text[2:], strict=False))
    for triple in triples:
        key = trigram_hash(*triple)
        offset = key // BUCKETS
        shards[key % BUCKETS][start + offset // 8] |= 1 << (offset % 8)


def build_filter(output: Path, items, indexes):
    shards = [bytearray() for _ in range(BUCKETS)]
    parts = []
    for item in items:
        key = item['id']
        groups = list(blocks(indexes[key]))
        if len(groups) < 3:
            continue
        for index, rows in enumerate(groups):
            path = f'assets/search/parts/{key}-{index}.json'
            version = write_json(output / path, rows)
            parts.append([key, f'{path}?v={version}'])
            add_filter(shards, rows)
    if not parts:
        return None
    directory = output / 'assets/search/map'
    directory.mkdir(parents=True, exist_ok=True)
    version = hashlib.sha256()
    for index, shard in enumerate(shards):
        version.update(shard)
        (directory / f'{index}.bin').write_bytes(shard)
    return {
        'parts': parts,
        'buckets': BUCKETS,
        'stride': BYTES_PER_BLOCK,
        'version': version.hexdigest()[:16],
    }
