import json
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from lxml import html

from readings import build_readings, highlight_examples


class ReadingBuildTests(unittest.TestCase):
    def test_highlighting_preserves_code_and_leaves_plain_fences_alone(self):
        article = html.fromstring(
            '<article><pre class="syntax"><code class="language-c">'
            '#include &lt;stdio.h&gt;\nif (x &lt; y) goto release;\n</code></pre>'
            '<pre><code class="language-c">int x;\n</code></pre></article>'
        )
        original = article.text_content()
        highlight_examples(article)
        self.assertEqual(article.text_content(), original)
        self.assertTrue(article.xpath('./pre[1]/code/span'))
        self.assertFalse(article.xpath('.//stdio.h | ./pre[2]/code/span'))

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.material = self.root / 'content/example'
        (self.material / 'content').mkdir(parents=True)
        (self.root / 'docs/assets').mkdir(parents=True)
        source = Path(__file__).resolve().parents[1] / 'src'
        shutil.copytree(source, self.root / 'src')
        self.catalog = [{'id': 'example', 'url': 'https://example.com/read/example/'}]

    def manifest(self, pages, fmt='interview'):
        (self.material / 'reading.json').write_text(
            json.dumps({'id': 'example', 'title': '读物', 'kind': '文章', 'format': fmt, 'pages': pages})
        )

    def test_article_is_readable_at_root_and_search_covers_the_ending(self):
        self.manifest([{'id': '001', 'title': '完整访谈', 'markdown': 'content/001.md'}])
        (self.material / 'content/001.md').write_text(
            '# 完整访谈\n\n[TOC]\n\n## 开场\n\n内容。\n\n## 结尾\n\n末尾的独立观点。'
        )
        indexes = build_readings(self.root, self.catalog)
        page = self.root / 'docs/read/example/index.html'
        self.assertTrue(page.is_file())
        self.assertIn('末尾的独立观点', page.read_text())
        self.assertIn('末尾的独立观点', indexes['example'][-1]['text'])
        self.assertEqual(indexes['example'][-1]['title'], '结尾')
        self.assertIn('#s-', indexes['example'][-1]['route'])
        self.assertEqual(indexes['example'][0]['route'], './')
        self.assertIn('data-index="search.json?v=', page.read_text())
        self.assertIn('../../assets/reader.css?', page.read_text())
        self.assertIn('../../assets/theme.js?', page.read_text())
        self.assertIn('theme-toggle"', page.read_text())
        self.assertIn('<summary>目录</summary>', page.read_text())
        self.assertEqual(page.read_text().count('data-section-id="'), 2)
        self.assertNotIn('class="copy-section"', page.read_text())

    def test_multiple_pages_rewrite_markdown_links_images_and_prev_next(self):
        self.manifest(
            [
                {'id': '001', 'title': '第一节', 'markdown': 'content/001.md'},
                {'id': '002', 'title': '第二节', 'markdown': 'content/002.md'},
            ],
            'book',
        )
        (self.material / 'assets').mkdir()
        (self.material / 'assets/chart.svg').write_text('<svg/>')
        (self.material / 'content/001.md').write_text(
            '# 第一节\n\n[![图](../assets/chart.svg)](../assets/chart.svg)\n\n[下一节](002.md#second)'
        )
        (self.material / 'content/002.md').write_text('# 第二节\n\n## 本课重点 {#second}\n\n[返回](001.md)')
        build_readings(self.root, self.catalog)
        output = self.root / 'docs/read/example'
        first = (output / 'index.html').read_text()
        second = (output / 'pages/002.html').read_text()
        self.assertTrue((output / 'assets/chart.svg').is_file())
        self.assertIn('src="assets/chart.svg"', first)
        self.assertIn('href="assets/chart.svg"', first)
        self.assertIn('href="pages/002.html#second"', first)
        self.assertIn('rel="next" href="pages/002.html"', first)
        self.assertIn('rel="prev" href="../index.html"', second)
        self.assertIn('../../../assets/reader.css?', second)
        self.assertIn('href="#second" data-section-id="second">本课重点</a>', second)
        self.assertIn('class="course-outline"', second)
        self.assertNotIn('<summary>目录</summary>', second)
        self.assertIn('aria-expanded="true"', second)
        self.assertNotIn('<summary><a ', second)
        self.assertEqual(second.count('href="#second"'), 1)
        self.assertIn('data-section-id="second"', second)
        self.assertIn('href="pages/002.html#second"', first)
        self.assertIn('aria-current="page"', second)

    def test_book_contents_redirects_and_is_skipped_in_navigation_and_search(self):
        self.manifest(
            [
                {'id': 'ch01', 'title': '第一章', 'markdown': 'content/ch01.md'},
                {'id': 'contents', 'title': '目录', 'markdown': 'content/contents.md'},
                {'id': 'ch02', 'title': '第二章', 'markdown': 'content/ch02.md'},
            ],
            'book',
        )
        (self.material / 'content/ch01.md').write_text('# 第一章\n\n## 基础 {#basics}\n\n内容')
        (self.material / 'content/contents.md').write_text('# 目录\n\n重复目录条目')
        (self.material / 'content/ch02.md').write_text('# 第二章\n\n## 应用 {#usage}\n\n内容')
        indexes = build_readings(self.root, self.catalog)
        output = self.root / 'docs/read/example'
        first = (output / 'index.html').read_text()
        second = (output / 'pages/ch02.html').read_text()
        legacy = (output / 'pages/contents.html').read_text()
        self.assertIn('http-equiv="refresh" content="0;url=../index.html"', legacy)
        self.assertIn('rel="next" href="pages/ch02.html"', first)
        self.assertIn('rel="prev" href="../index.html"', second)
        self.assertNotIn('contents.html', first)
        self.assertIn('href="../index.html"', second)
        self.assertIn('data-chapter="ch01"', second)
        outline = json.loads((output / 'outline.json').read_text())
        self.assertEqual(outline['ch01'], [['basics', '基础', 2]])
        self.assertNotIn('class="chapter-outline" open><summary><a href="../index.html"', second)
        self.assertEqual(
            [row['route'] for row in indexes['example']],
            ['./', './#basics', 'pages/ch02.html', 'pages/ch02.html#usage'],
        )

    def test_numbered_steps_keep_their_numbers_across_source_comments(self):
        self.manifest([{'id': '001', 'title': '协议步骤', 'markdown': 'content/001.md'}])
        (self.material / 'content/001.md').write_text(
            '# 协议步骤\n\n1. 发出请求。\n\n<!-- SOURCE page-2 -->\n\n'
            '2. 接收回应。\n\n<!-- SOURCE page-3 -->\n\n3. 提交。'
        )
        build_readings(self.root, self.catalog)
        html = (self.root / 'docs/read/example/index.html').read_text()
        self.assertNotIn('<!-- SOURCE page-', html)
        self.assertIn('<ol start="2">', html)
        self.assertIn('<ol start="3">', html)

    def test_copy_excludes_hidden_anchors_and_keeps_html_examples(self):
        self.manifest([{'id': 'ch03', 'title': '战略式编程', 'markdown': 'content/ch03.md'}], 'book')
        (self.material / 'content/ch03.md').write_text(
            '# 第3章\n\n## 3.2 战略式编程 {#strategy}\n\n'
            '<!-- SOURCE pdf-026-b005 -->\n<div id="pdf-026-b005" hidden></div>\n'
            '<span hidden="hidden" id="anchor-span"></span>\n'
            '<a id="anchor-link" hidden></a>\n'
            '成为优秀软件设计者的第一步。\n\n'
            '- 主词条 <!-- SOURCE pdf-123-b001 -->\n'
            '    - 子词条甲 <!-- SOURCE pdf-123-b002 --><!-- SOURCE pdf-123-b003 -->\n'
            '    - 子词条乙 <!-- SOURCE pdf-123-b004 -->\n\n'
            '<div class="example">可见内容</div>\n\n'
            '行内 HTML 示例 `<div hidden></div>`。\n\n'
            '```html\n<div id="code-hidden" hidden></div>\n<!-- SOURCE literal -->\n```\n\n'
            '    <div id="indented-code" hidden></div>\n\n'
            '## 下一节 {#next}\n\n下一节正文。'
        )
        build_readings(self.root, self.catalog)
        page = (self.root / 'docs/read/example/index.html').read_text()
        payload = json.loads(
            re.search(r'class="section-copy-data"[^>]*>(.*?)</script>', page, re.DOTALL)[1]
        )
        text = next(chunk['text'] for chunk in payload['chunks'] if chunk['id'] == 'strategy')
        self.assertNotIn('pdf-026-b005', text)
        self.assertNotIn('pdf-123-', text)
        self.assertIn('- 主词条\n    - 子词条甲\n    - 子词条乙', text)
        self.assertNotIn('anchor-span', text)
        self.assertNotIn('anchor-link', text)
        self.assertIn('成为优秀软件设计者的第一步。', text)
        self.assertIn('<div class="example">可见内容</div>', text)
        self.assertIn('`<div hidden></div>`', text)
        self.assertIn('<div id="code-hidden" hidden></div>', text)
        self.assertIn('<!-- SOURCE literal -->', text)
        self.assertIn('    <div id="indented-code" hidden></div>', text)
        self.assertNotIn('下一节正文', text)
        self.assertIn('<div id="pdf-026-b005" hidden></div>', page)

    def test_course_copy_includes_nested_sections_and_keeps_code_exact(self):
        renamed = self.material.with_name('nju-gense-2026')
        self.material.rename(renamed)
        self.material = renamed
        self.catalog = [{'id': 'nju-gense-2026', 'url': 'https://example.com/read/course/'}]
        self.manifest([{'id': '04', 'title': '课程', 'markdown': 'content/04.md'}], 'course')
        manifest = self.material / 'reading.json'
        data = json.loads(manifest.read_text())
        data['id'] = 'nju-gense-2026'
        manifest.write_text(json.dumps(data))
        (self.material / 'assets').mkdir()
        (self.material / 'assets/figure.svg').write_text('<svg/>')
        (self.material / 'content/04.md').write_text(
            '# 本课\n\n## 会成长的个人助手 {#assistant}\n\n*原片 00:00–06:37*\n{: #time}\n\n'
            '- 第一点\n\n![图](../assets/figure.svg)\n\n### 代码 {#code}\n\n'
            '```html\n## 代码中的标题\n{: #literal}\n<!-- SOURCE literal -->\n</script>\n```\n\n'
            '## 下一节 {#next}\n\n下一节正文。'
        )
        indexes = build_readings(self.root, self.catalog)
        html = (self.root / 'docs/read/nju-gense-2026/index.html').read_text()
        raw = re.search(r'class="section-copy-data"[^>]*>(.*?)</script>', html, re.DOTALL)[1]
        payload = json.loads(raw)
        self.assertEqual([row['level'] for row in payload['chunks']], [2, 3, 2])
        payload = {row['id']: row['text'] for row in payload['chunks']}
        self.assertEqual(set(payload), {'assistant', 'code', 'next'})
        self.assertIn('## 会成长的个人助手\n', payload['assistant'])
        self.assertIn('*原片 00:00–06:37*', payload['assistant'])
        self.assertNotIn('{: #time}', payload['assistant'])
        self.assertIn('https://example.com/read/course/assets/figure.svg', payload['assistant'])
        self.assertNotIn('### 代码', payload['assistant'])
        self.assertIn('### 代码', payload['code'])
        self.assertIn('## 代码中的标题\n{: #literal}\n<!-- SOURCE literal -->\n</script>', payload['code'])
        self.assertNotIn('下一节正文', payload['assistant'])
        self.assertNotIn('会成长', payload['code'])
        self.assertNotIn('</script>', raw)
        self.assertEqual(html.count('data-section-id="'), 3)
        self.assertNotIn('复制本节', indexes['nju-gense-2026'][0]['text'])


if __name__ == '__main__':
    unittest.main()
