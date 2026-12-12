"""Integration tests generate a small site in a disposable directory."""

import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from lxml import html
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))

import build
from companion import chapter_groups
from media import frame_seconds
from search_index import build_filter, trigram_hash
from site_utils import digest, write_json


def material(key, kind='文章', external=False):
    path = key if external else f'read/{key}'
    return {
        'id': key,
        'title': f'作品 <{key}> & 讲义',
        'kind': kind,
        'topics': [],
        'detail': '个人阅读',
        'description': '样例 {{TITLE}}',
        'subtitle': '副标题',
        'source_keys': ['private-marker'],
        'cover': f'{key}.svg',
        'url': f'https://example.test/{path}/',
        'searchPath': 'search.json',
    }


class SiteTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.docs = self.root / 'docs'
        self.catalog = self.root / 'data/library.json'
        self.source = self.root / 'content/essay'
        self.article = self.source / 'content/essay.md'
        self.cache = self.root / 'maintenance/book-search-source.json'
        shutil.copytree(build.ROOT / 'src', self.root / 'src')
        self.article.parent.mkdir(parents=True)
        (self.source / 'assets').mkdir()
        Image.new('RGB', (640, 480), 'white').save(self.source / 'assets/photo.jpg')
        self.article.write_text(
            '# 一篇文章\n\n## 一个标题\n\n![图 1](../assets/photo.jpg)\n\n图 1：数据流向。\n'
        )
        write_json(
            self.source / 'reading.json',
            {
                'id': 'essay',
                'title': '一篇文章',
                'kind': '文章',
                'format': 'essay',
                'pages': [{'id': 'article', 'title': '一篇文章', 'markdown': 'content/essay.md'}],
            },
        )
        self.local = material('essay')
        self.remote = material('book', '书籍', True)
        write_json(self.catalog, [self.local, self.remote])
        self.snapshot = {
            'docs': [
                {'title': '第 1 章', 'location': 'chapter.html', 'text': '完整正文'},
                {'title': '1.1 <b>小节</b>', 'location': 'chapter.html#section', 'text': '内容 A'},
            ]
        }
        write_json(self.cache, self.snapshot)

    def build(self, sync=False):
        return build.build(sync=sync, root=self.root)

    def manifest(self):
        return {
            str(f.relative_to(self.docs)): digest(f.read_bytes())
            for f in self.docs.rglob('*')
            if f.is_file()
        }

    def test_metadata_versions_escaping_dimensions_and_determinism(self):
        report = self.build()
        self.assertEqual(report['checks']['pages'], 1)
        self.assertEqual(report['checks']['images'], 1)
        self.assertEqual(report['checks']['external_pages'], 1)
        home = (self.docs / 'index.html').read_text()
        self.assertIn('作品 &lt;essay&gt; &amp; 讲义', home)
        self.assertIn('样例 {{TITLE}}', home)
        self.assertIn('href="read/essay/"', home)
        self.assertNotIn('private-marker', home)
        text = (self.docs / 'read/essay/index.html').read_text()
        image = html.fromstring(text).xpath('//article//img')[0]
        self.assertEqual((image.get('width'), image.get('height')), ('640', '480'))
        self.assertIn('数据流向', image.get('alt'))
        first = self.manifest()
        self.build()
        self.assertEqual(first, self.manifest())

    def test_only_a_nearby_opening_image_is_eager(self):
        picture = '![正文插图](../assets/photo.jpg)\n\n'
        for introduction, loading in [('', None), ('长段落。' * 300, 'lazy')]:
            self.article.write_text(f'# 标题\n\n{introduction}\n\n{picture}{picture}')
            self.build()
            images = html.fromstring((self.docs / 'read/essay/index.html').read_text()).xpath(
                '//article//img'
            )
            self.assertEqual([image.get('loading') for image in images], [loading, 'lazy'])

    def test_refresh_updates_versions_even_if_only_source_body_changed(self):
        self.build()
        original = self.manifest()
        self.snapshot['docs'][-1]['text'] = '内容 B'
        with patch.object(build, 'fetch_index', return_value=self.snapshot) as fetch:
            self.build(sync=True)
            fetch.assert_called_once()
        now = self.manifest()
        for name in [
            'index.html',
            'assets/search-index.json',
            'assets/search/book.json',
            'assets/catalog.json',
        ]:
            self.assertNotEqual(original[name], now[name], name)
        rows = json.loads((self.docs / 'assets/search/book.json').read_text())
        self.assertEqual(rows[1], {'route': 'chapter.html#section', 'title': '1.1 小节', 'text': '内容 B'})
        self.assertEqual(original['assets/reader.js'], now['assets/reader.js'])
        self.assertEqual(json.loads(self.cache.read_text()), self.snapshot)

    def test_only_a_verified_refresh_sets_the_snapshot_time(self):
        self.assertIsNone(self.build()['external_sources']['book']['snapshot_at'])
        with patch.object(build, 'fetch_index', return_value=self.snapshot):
            source = self.build(sync=True)['external_sources']['book']
        self.assertIsNotNone(source['snapshot_at'])
        self.cache.touch()
        self.assertEqual(self.build()['external_sources']['book'], source)
        write_json(self.catalog, [self.local, {**self.remote, 'searchPath': 'new.json'}])
        with patch.object(build, 'fetch_index', return_value=self.snapshot) as fetch:
            self.assertTrue(self.build()['external_sources']['book']['url'].endswith('/new.json'))
            fetch.assert_called_once()

    def test_removed_material_leaves_no_page_image_cover_or_search_entry(self):
        self.build()
        write_json(self.catalog, [self.remote])
        self.build()
        self.assertFalse((self.docs / 'read/essay').exists())
        self.assertFalse((self.docs / 'assets/essay.svg').exists())
        self.assertNotIn('essay', (self.docs / 'assets/search-index.json').read_text())
        self.assertTrue(self.article.exists())
        self.assertTrue((self.source / 'assets/photo.jpg').exists())

    def test_broken_link_failed_download_or_empty_snapshot_keeps_working_site(self):
        self.build()
        original = self.manifest()
        for value in (RuntimeError('原站离线'), {'docs': []}):
            with self.subTest(value=value), patch.object(build, 'fetch_index', side_effect=[value]):
                with self.assertRaises((RuntimeError, ValueError)):
                    self.build(sync=True)
                self.assertEqual(self.manifest(), original)
                self.assertEqual(json.loads(self.cache.read_text()), self.snapshot)
        self.article.write_text('# 标题\n\n[旧地址](#missing)')
        with self.assertRaisesRegex(ValueError, '锚点缺失'):
            self.build()
        self.assertEqual(self.manifest(), original)

    def test_failed_release_check_keeps_snapshot_and_site(self):
        self.build()
        original = self.manifest()
        snapshot = self.cache.read_bytes()

        def reject(stage):
            self.assertNotEqual(stage, self.docs)
            self.assertTrue((stage / 'index.html').is_file())
            raise RuntimeError('验收失败')

        self.snapshot['docs'][0]['text'] = '新内容'
        with (
            patch.object(build, 'fetch_index', return_value=self.snapshot),
            self.assertRaisesRegex(RuntimeError, '验收失败'),
        ):
            build.build(root=self.root, sync=True, verify=reject)
        self.assertEqual(snapshot, self.cache.read_bytes())
        self.assertEqual(self.manifest(), original)

    def test_interrupted_swap_rolls_back_both_site_and_metadata(self):
        self.build()
        original = self.manifest()
        report = (self.root / 'maintenance/build.json').read_text()
        rename = Path.rename

        def fail_once(source, target):
            if source.name == 'next-1':
                raise OSError('simulated interruption')
            return rename(source, target)

        self.article.write_text('# 标题\n\n## 新内容\n\n更新')
        with patch.object(Path, 'rename', fail_once), self.assertRaisesRegex(OSError, 'interruption'):
            self.build()
        self.assertEqual(original, self.manifest())
        self.assertEqual(report, (self.root / 'maintenance/build.json').read_text())

    def test_unrelated_or_hand_edited_output_is_not_discarded(self):
        self.build()
        for name in ('index.html', 'unrelated.txt'):
            with self.subTest(name=name):
                file = self.docs / name
                old = file.read_bytes() if file.exists() else None
                file.write_text('人工修改')
                with self.assertRaisesRegex(ValueError, '未登记或已手改'):
                    self.build()
                self.assertEqual(file.read_text(), '人工修改')
                if old is not None:
                    file.write_bytes(old)

    def test_rejects_duplicate_ids_and_invalid_or_hidden_source_content(self):
        for change in ({'id': 'essay'}, {'cover': 'essay.svg'}, {'id': '../bad'}, {'kind': '其它'}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                build.validate_catalog([self.local, {**self.remote, **change}])
        for body in (
            '<div hidden>私人内容</div>',
            '![图片](../../other.png)',
            '<iframe src="elsewhere"></iframe>',
        ):
            self.article.write_text('# 标题\n\n' + body)
            with self.subTest(body=body), self.assertRaises(ValueError):
                self.build()
        self.assertFalse(self.docs.exists())

    def test_chinese_heading_survives_insertion_and_keeps_legacy_anchor(self):
        self.build()
        page = self.docs / 'read/essay/index.html'
        first = html.fromstring(page.read_text()).xpath('//article/h2/@id')[0]
        write_json(self.root / 'data/legacy-fragments.json', {'essay': {'article': {first: '_2'}}})
        self.article.write_text('# 标题\n\n## 另一个标题\n\n第一段\n\n## 一个标题\n\n第二段')
        self.build()
        doc = html.fromstring(page.read_text())
        self.assertEqual(doc.xpath('//article/h2/@id')[1], first)
        self.assertEqual(doc.xpath('//article/h2/span[@class="legacy-anchor"]/@id'), ['_2'])
        self.assertEqual(doc.xpath('//span[@id="_2"]/parent::h2/@id'), [first])


class IndexTests(unittest.TestCase):
    def test_natural_section_order_with_intro_and_double_digits(self):
        rows = [
            {'route': f'第28章-锁/sections/{name}.html', 'title': name}
            for name in ['28.10', 'introduction', '28.2', '28.1', 'references']
        ]
        self.assertEqual(
            [title for _, title in chapter_groups(rows)[0]['pages']],
            ['introduction', '28.1', '28.2', '28.10', 'references'],
        )

    def test_timecodes_are_local_to_the_video_section(self):
        self.assertEqual(frame_seconds('图 3：01:28:40，讲义', 5200, 5330), 5320)
        self.assertEqual(frame_seconds('图 3：98:25，讲义', 5700, 6000), 5905)
        self.assertEqual(frame_seconds('图 3：约 01:28。', 5200, 5330), 5280)
        self.assertIsNone(frame_seconds('图 3：00:02，讲义', 0, 250))
        self.assertIsNone(frame_seconds('图 3：课堂板书', 40, 80))

    def test_filter_contains_every_trigram_including_titles_and_chapter_context(self):
        with tempfile.TemporaryDirectory() as folder, patch('search_index.BLOCK_BYTES', 8):
            output = Path(folder)
            rows = [
                {'title': f'节 {i}', 'chapter': '出处章节', 'text': f'数字签名{i} SQL 独立词'}
                for i in range(4)
            ]
            lookup = build_filter(output, [{'id': 'article'}], {'article': rows})
            merged = []
            for block, (_, file) in enumerate(lookup['parts']):
                merged.extend(json.loads((output / file.split('?')[0]).read_text()))
                for value in rows[block].values():
                    text = value.lower()
                    for triple in zip(text, text[1:], text[2:], strict=False):
                        key = trigram_hash(*triple)
                        offset, bucket = divmod(key, lookup['buckets'])
                        bits = (output / f'assets/search/map/{bucket}.bin').read_bytes()
                        self.assertTrue(bits[block * lookup['stride'] + offset // 8] & (1 << (offset % 8)))
            self.assertEqual(merged, rows)


if __name__ == '__main__':
    unittest.main()
