"""Optional end-to-end checks. All writes go to an isolated browser profile and temporary downloads."""

from __future__ import annotations

import argparse
import functools
import json
import threading
import unittest
from contextlib import contextmanager
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[1]
BOOK = '/read/database-system-concepts-7e/'
CHAPTER = BOOK + 'pages/ch23.html'
COURSE = '/read/nju-gense-2026/pages/10.html'
ARTICLE = '/read/bv1a5sf6neqv/'
OTHER_BOOK = '/read/a-philosophy-of-software-design/'
options = None


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class Preview(ThreadingHTTPServer):
    request_queue_size = 128

    def handle_error(self, request, client_address):
        import sys

        if not isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError)):
            super().handle_error(request, client_address)


@contextmanager
def preview():
    handler = functools.partial(QuietHandler, directory=str(options.docs.resolve()))
    with Preview(('127.0.0.1', 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f'http://127.0.0.1:{server.server_port}'
        finally:
            server.shutdown()
            thread.join()


def position(page):
    return page.evaluate("""() => JSON.parse(localStorage.getItem(
        "reading-room:progress:" + document.querySelector(".prose").dataset.materialId))""")


def highlight(page, key):
    return page.evaluate(
        """key => {
      const range = CSS.highlights?.get(key)?.values().next().value;
      const mark = document.querySelector("mark[data-reader-mark='" + key + "']");
      if (!range && !mark) return null;
      return { text: range?.toString() ?? mark.textContent,
        y: (range || mark).getBoundingClientRect().y };
    }""",
        key,
    )


def select_excerpt(page):
    return page.evaluate("""() => {
      const node = Array.from(document.querySelectorAll(".prose > p")).find(p =>
        p.firstChild?.nodeType === Node.TEXT_NODE && p.firstChild.length > 35);
      node.scrollIntoView({block:"center"});
      const selection = getSelection();
      const range = document.createRange();
      range.setStart(node.firstChild, 2);
      range.setEnd(node.firstChild, 22);
      selection.removeAllRanges();
      selection.addRange(range);
      return selection.toString();
    }""")


class BrowserChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pw = sync_playwright().start()
        cls.addClassCleanup(cls.pw.stop)
        if options.browser == 'chrome':
            cls.browser = cls.pw.chromium.launch(channel='chrome')
        else:
            cls.browser = getattr(cls.pw, options.browser).launch()
        cls.addClassCleanup(cls.browser.close)
        site = preview()
        cls.base = site.__enter__()
        cls.addClassCleanup(site.__exit__, None, None, None)
        print(f'{options.browser} {cls.browser.version}', flush=True)

    def setUp(self):
        self.errors = []
        self.ctx = self.browser.new_context(viewport={'width': 1366, 'height': 800}, locale='zh-CN')
        self.ctx.add_init_script("""Object.defineProperty(navigator, "clipboard", {
          value: {writeText: async value => { if (window.refuseCopy) throw Error("denied"); window.copied = value; }}
        })""")
        self.page = self.new_page()
        self.addCleanup(self.ctx.close)

    def new_page(self):
        page = self.ctx.new_page()
        page.set_default_timeout(8000)
        page.on('pageerror', lambda error: self.errors.append(str(error)))
        return page

    def tearDown(self):
        self.assertFalse(self.errors)

    def open(self, path, base=None):
        self.page.goto((base or self.base) + path, wait_until='domcontentloaded', timeout=20000)
        self.page.wait_for_selector('html.enhanced', state='attached', timeout=20000)

    def shot(self, name):
        if options.screenshots:
            self.page.screenshot(path=options.screenshots / (name + '.png'), animations='disabled')

    def find(self, query, selector='#search'):
        self.page.fill(selector, query)
        self.page.wait_for_function("""() => {
          const status = document.querySelector(".search-status").textContent;
          return status.includes("找到") && !status.includes("正在") &&
            document.querySelector(".document-result") && !document.querySelector(".document-result").hidden;
        }""")

    def test_article_series(self):
        self.open('/')
        p = self.page
        p.click('[data-filter="Anthropic"]')
        series = p.locator('[data-id="anthropic-fde-notes"] .series')
        expect(series.locator('summary')).to_have_text('FDE · 5 篇')
        expect(series.locator('a')).to_have_count(5)
        expect(series.locator('a').first).to_be_visible()
        for width in (1366, 390, 320):
            p.set_viewport_size({'width': width, 'height': 844})
            self.assertTrue(p.evaluate('document.documentElement.scrollWidth <= innerWidth'))
        p.reload()
        series.locator('a').nth(2).click()
        expect(p.locator('article')).to_have_attribute('data-page-id', '03')
        expect(p.locator('article img')).to_have_count(8)
        p.click('a[rel="next"]')
        expect(p.locator('article')).to_have_attribute('data-page-id', '04')
        self.open('/?category=Anthropic')
        self.find('黄金数据集')
        self.assertIn('Anthropic', p.locator('#results-list a').first.inner_text())
        p.click('[data-filter="全部"]')
        self.assertNotIn('category=', p.url)

    def test_search_and_exact_jump(self):
        self.open('/')
        p = self.page
        for term, label in [
            ('FDE', '帆软'),
            ('OSTEP 锁', '第 28 章'),
            ('南京大学 系统调用', '南京大学操作系统'),
            ('__do_global_ctor_aux', '11.4.1'),
            ('数字签名', '9.9.3.1'),
        ]:
            p.fill('#search', '')
            self.find(term)
            self.assertIn(label, p.locator('#results-list a').first.inner_text())
        self.shot('search-signature')
        other = self.new_page()
        other.goto(p.locator('#results-list a').first.get_attribute('href'))
        other.wait_for_selector('.find-bar:visible')
        self.assertEqual(highlight(other, 'active-match')['text'], '数字签名')
        self.assertTrue(other.url.endswith('/ch09.html#9931'), other.url)
        other.close()
        p.locator('#results-list a').first.click()
        p.wait_for_selector('.find-bar:visible')
        self.assertTrue(p.url.endswith('/ch09.html#9931'), p.url)
        match = highlight(p, 'active-match')
        self.assertEqual(match['text'], '数字签名')
        self.assertTrue(
            p.evaluate("""() => {
            const active = CSS.highlights?.get('active-match')?.values().next().value;
            const node = active?.startContainer.parentElement || document.querySelector('mark[data-reader-mark="active-match"]');
            return node.closest("p")?.textContent.includes("公钥技术还可用于");
        }""")
        )
        self.assertTrue(60 < match['y'] < 620, match)
        self.shot('exact-match')
        initial = p.locator('.find-count').inner_text()
        p.click('[data-find="1"]')
        self.assertNotEqual(p.locator('.find-count').inner_text(), initial)
        p.click('[data-find="-1"]')
        self.assertEqual(p.locator('.find-count').inner_text(), initial)
        p.keyboard.press('Escape')
        self.assertIsNone(highlight(p, 'active-match'))

    def test_find_bar_does_not_cover_article_or_move_it_on_close(self):
        self.open(CHAPTER)
        p = self.page
        p.set_viewport_size({'width': 320, 'height': 844})
        p.click('.mobile-dock [data-open=font-menu]')
        for _ in range(6):
            p.click('#font-up')
        p.check('[data-pref="immersive"]')
        p.keyboard.press('Escape')
        expect(p.locator('.top')).to_be_hidden()
        p.keyboard.press('/')
        self.find('事务', '.search')
        p.locator('[data-scope="chapter"]').click()
        p.locator('.document-result').nth(2).click()
        expect(p.locator('.find-bar')).to_be_visible()
        for width in (1366, 840, 390, 320):
            p.set_viewport_size({'width': width, 'height': 844})
            bar = p.locator('.find-bar').bounding_box()
            header = p.locator('.top').bounding_box()
            self.assertLessEqual(bar['y'] + bar['height'], header['y'] + header['height'])
            self.assertGreaterEqual(bar['x'], 0)
            self.assertLessEqual(bar['x'] + bar['width'], width)
            footer = p.locator('.quick-actions').bounding_box()
            self.assertAlmostEqual(footer['y'] + footer['height'], 844, delta=1)
            self.assertAlmostEqual(footer['width'], width, delta=1)
            self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), width)
        p.click('[data-find="1"]')
        p.wait_for_timeout(200)
        self.shot('mobile-find')
        self.assertTrue(60 < highlight(p, 'active-match')['y'] < 650)
        before = p.locator('.prose').bounding_box()['y']
        p.click('[data-find="close"]')
        expect(p.locator('.top')).to_be_hidden()
        self.assertIsNone(highlight(p, 'active-match'))
        self.assertAlmostEqual(p.locator('.prose').bounding_box()['y'], before, delta=4)

    def test_book_lookup_and_back(self):
        self.open(CHAPTER)
        p = self.page
        p.evaluate('scrollTo(0, 25312)')
        p.wait_for_timeout(200)
        y = p.evaluate('scrollY')
        p.keyboard.press('Escape')
        self.assertEqual(p.evaluate('scrollY'), y)
        expect(p.locator('#reader-nav [aria-current="location"]')).to_be_in_viewport()
        expect(p.locator('.search')).to_be_in_viewport()
        self.shot('desktop-reading')
        self.find('事务', '.search')
        self.assertIn('17', p.locator('.document-result').first.inner_text())
        self.assertEqual(p.locator('.document-result').count(), 12)
        p.click('.show-more')
        self.assertEqual(p.locator('.document-result').count(), 24)
        p.click('[data-scope="chapter"]')
        self.assertTrue(
            all(
                '/ch23.html' in link
                for link in p.locator('.document-result').evaluate_all('(links) => links.map(a=>a.href)')
            )
        )
        second = p.locator('.document-result').nth(1)
        other = self.new_page()
        other.goto(second.get_attribute('href'))
        other.wait_for_selector('.find-bar:visible')
        count = other.locator('.find-count').inner_text()
        other.close()
        second.click()
        p.wait_for_selector('.find-bar:visible')
        self.assertEqual(p.locator('.find-count').inner_text(), count)
        self.assertEqual(highlight(p, 'active-match')['text'], '事务')
        p.click('#back-to-reading')
        self.assertAlmostEqual(p.evaluate('scrollY'), y, delta=8)
        p.click('[data-scope="book"]')
        expect(p.locator('.document-result').first).to_contain_text('17')
        p.locator('.document-result').first.click()
        p.wait_for_url('**/ch17.html*')
        p.click('#back-to-reading')
        p.wait_for_url('**/ch23.html')
        p.wait_for_timeout(250)
        self.assertAlmostEqual(p.evaluate('scrollY'), y, delta=10)

    def test_progress_settings_and_history(self):
        self.open(CHAPTER)
        p = self.page
        p.evaluate('scrollTo(0, Math.round(document.documentElement.scrollHeight * .45))')
        p.wait_for_timeout(500)
        saved = position(p)
        self.assertEqual(saved['page'], 'ch23')
        self.assertTrue(saved['section'])
        p.click('.font-toggle')
        p.click('#font-up')
        for field, value in [('leading', 'loose'), ('measure', 'narrow'), ('face', 'serif')]:
            p.select_option(f'[data-pref="{field}"]', value)
        p.check('[data-pref="immersive"]')
        p.keyboard.press('Escape')
        expect(p.locator('.top')).to_be_hidden()
        expect(p.locator('.focus-control[data-open=font-menu]')).to_be_focused()
        p.click('.focus-control[data-nav]')
        expect(p.locator('#nav-panel [aria-current="location"]')).to_be_in_viewport()
        p.keyboard.press('Escape')
        p.click('#exit-focus')
        p.wait_for_timeout(550)
        after = position(p)
        self.assertEqual(
            (after['page'], after['anchor'], after['offset']),
            (saved['page'], saved['anchor'], saved['offset']),
        )
        current_y = p.evaluate('scrollY')
        self.open(COURSE)
        p.evaluate('scrollTo(0, 5500)')
        p.wait_for_timeout(480)
        self.open('/')
        self.assertEqual(p.locator('.recent-link').count(), 2)
        self.shot('recent')
        p.locator('.recent-link', has_text='数据库系统概念').click()
        p.wait_for_url('**/ch23.html')
        p.wait_for_timeout(600)
        self.assertAlmostEqual(p.evaluate('scrollY'), current_y, delta=10)
        self.assertEqual(position(p)['preview'], after['preview'])
        p.reload()
        p.wait_for_timeout(550)
        self.assertAlmostEqual(p.evaluate('scrollY'), current_y, delta=10)

    def test_tap_annotation_and_keep_note(self):
        context = self.browser.new_context(viewport={'width': 390, 'height': 844}, has_touch=True)
        self.addCleanup(context.close)
        p = context.new_page()
        p.on('pageerror', lambda error: self.errors.append(str(error)))
        p.goto(self.base + CHAPTER)
        p.wait_for_selector('html.enhanced', state='attached')
        quote = select_excerpt(p)
        mark = p.locator('#highlight-text')
        mark.tap()
        self.assertEqual(highlight(p, 'annotation')['text'], quote)

        def tap_mark():
            x, y = p.evaluate("""() => {
                const range = CSS.highlights?.get("annotation")?.values().next().value ??
                    document.querySelector('mark[data-reader-mark="annotation"]');
                const rect = Array.from(range.getClientRects()).filter(r => r.width > 5).at(-1);
                return [rect.x + rect.width / 2, rect.y + rect.height / 2];
            }""")
            p.touchscreen.tap(x, y)
            expect(mark).to_have_text('取消划线')
            expect(mark).to_be_visible()

        tap_mark()
        p.locator('#annotate-text').tap()
        p.fill('#note-text', '保留这条笔记')
        p.select_option('#note-label', '值得复习')
        p.locator('#note-edit [type=submit]').tap()
        tap_mark()
        expect(p.locator('#annotate-text')).to_have_text('编辑笔记')
        mark.tap()
        self.assertIsNone(highlight(p, 'annotation'))
        p.reload()
        p.wait_for_selector('html.enhanced', state='attached')
        self.assertIsNone(highlight(p, 'annotation'))
        p.locator('.mobile-dock [data-open=notebook]').tap()
        card = p.locator('.note-card')
        expect(card).to_have_count(1)
        for expected in [quote, '保留这条笔记', '值得复习']:
            expect(card).to_contain_text(expected)

    def test_reselect_part_of_annotation(self):
        p = self.page
        p.add_init_script('Object.defineProperty(window, "Highlight", {value: undefined})')
        self.open(CHAPTER)
        select_excerpt(p)
        button = p.locator('#highlight-text')
        button.click()
        p.locator('mark[data-reader-mark="annotation"]').first.evaluate("""mark => {
            const range = new Range();
            range.setStart(mark.firstChild, 2);
            range.setEnd(mark.firstChild, 5);
            getSelection().removeAllRanges();
            getSelection().addRange(range);
        }""")
        expect(button).to_have_text('取消划线')
        p.keyboard.press('Escape')
        expect(button).to_be_hidden()
        p.evaluate('getSelection().removeAllRanges()')
        p.locator('mark[data-reader-mark="annotation"]').first.click()
        expect(button).to_be_visible()
        button.press('Enter')
        self.assertIsNone(highlight(p, 'annotation'))
        self.assertEqual(p.evaluate('JSON.parse(localStorage.getItem("reading-room:notes-v1"))'), [])

    def test_notes_export_recovery_and_locations(self):
        self.open(CHAPTER)
        p = self.page
        p.click('[data-bookmark]:visible')
        expect(p.locator('[data-bookmark]:visible')).to_have_attribute('aria-pressed', 'true')
        quote = select_excerpt(p)
        p.click('#highlight-text')
        self.assertEqual(highlight(p, 'annotation')['text'], quote)
        select_excerpt(p)
        p.click('#annotate-text')
        p.fill('#note-text', '测试笔记 **复习**')
        p.select_option('#note-label', '值得复习')
        p.click('#note-edit [type=submit]')
        p.click('.notes-toggle')
        expect(p.locator('.note-card')).to_have_count(3)
        self.shot('notebook')
        p.select_option('#note-kind', '值得复习')
        expect(p.locator('.note-card')).to_have_count(1)
        with p.expect_download() as dl:
            p.click('#export-md')
        markdown = dl.value.path().read_text(encoding='utf-8')
        for part in [quote, '测试笔记', '值得复习', 'https://yus3nable.github.io/read/', 'ch23.html']:
            self.assertIn(part, markdown)
        self.assertNotIn(' · 书签', markdown)
        with p.expect_download() as dl:
            p.click('#export-json')
        backup = dl.value.path()
        self.assertEqual(len(json.loads(backup.read_text())['notes']), 3)
        p.evaluate('localStorage.clear()')
        self.open('/')
        p.click('#show-notes')
        expect(p.locator('.note-card')).to_have_count(0)
        for count in (3, 0):
            p.set_input_files('#note-file', backup)
            expect(p.locator('#note-status')).to_contain_text(f'已导入 {count} 条')
            expect(p.locator('.note-card')).to_have_count(3)
        link = p.locator('.note-card', has_text='值得复习').locator('a')
        other = self.new_page()
        other.goto(link.get_attribute('href'))
        other.wait_for_selector('html.enhanced', state='attached')
        other.wait_for_timeout(300)
        self.assertEqual(highlight(other, 'annotation')['text'], quote)
        self.assertTrue(0 <= highlight(other, 'annotation')['y'] < 750)
        self.assertNotIn('~rr~', other.url)
        other.close()
        link.click()
        p.wait_for_selector('html.enhanced', state='attached')
        p.wait_for_timeout(350)
        self.assertEqual(highlight(p, 'annotation')['text'], quote)
        self.assertTrue(0 <= highlight(p, 'annotation')['y'] < 750)
        p.click('.notes-toggle')
        card = p.locator('.note-card', has_text='值得复习')
        card.get_by_text('编辑').click()
        p.fill('#note-text', '更改后的内容')
        p.click('#note-edit [type=submit]')
        expect(card).to_contain_text('更改后的内容')
        p.once('dialog', lambda dialog: dialog.accept())
        card.get_by_text('移除').click()
        expect(p.locator('.note-card')).to_have_count(2)
        p.set_input_files(
            '#note-file', {'name': 'bad.json', 'mimeType': 'application/json', 'buffer': b'{"bad":1}'}
        )
        expect(p.locator('#note-status')).to_contain_text('格式有误')
        expect(p.locator('.note-card')).to_have_count(2)

    def test_copy_footnotes_code_and_retry(self):
        self.open(CHAPTER)
        p = self.page
        section = p.locator('.prose :is(h2,h3,h4,h5)', has_text='23.8.4').first.locator('button')
        section.click()
        expect(section).to_have_attribute('data-copy-state', 'copied')
        copied = p.evaluate('window.copied')
        self.assertEqual(copied.count('[^ch23-2]:'), 1)
        self.assertIn('Multi-Paxos', copied)
        p.evaluate('window.refuseCopy = true')
        section.click()
        expect(section).to_have_attribute('data-copy-state', 'error')
        p.evaluate('window.refuseCopy = false')
        section.click()
        expect(section).to_have_attribute('data-copy-state', 'copied')
        self.open(BOOK + 'pages/ch09.html')
        box = p.locator('.code-box').first
        box.get_by_text('复制代码').click()
        self.assertEqual(p.evaluate('window.copied'), box.locator('pre').text_content())
        box.get_by_text('折行').click()
        expect(box.locator('pre')).to_have_css('white-space', 'pre-wrap')
        p.click('.font-toggle')
        p.check('[data-pref=cite]')
        p.keyboard.press('Escape')
        p.locator('.copy-section').first.click()
        self.assertIn('https://yus3nable.github.io/', p.evaluate('window.copied'))

    def test_viewer_and_video(self):
        p = self.page
        p.set_viewport_size({'width': 390, 'height': 844})
        self.open(COURSE)
        img = p.locator('.image-link').first
        img.scroll_into_view_if_needed()
        y = p.evaluate('scrollY')
        self.assertTrue(img.get_attribute('data-video').endswith('?t=40'))
        img.click()
        p.wait_for_function('document.querySelector("#viewer img").naturalWidth > 0')
        self.assertEqual(p.locator('#image-video').get_attribute('href'), img.get_attribute('data-video'))
        original = p.locator('#viewer img').bounding_box()['width']
        p.click('[data-zoom="1"]')
        self.assertGreater(p.locator('#viewer img').bounding_box()['width'], original)
        self.shot('viewer')
        p.keyboard.press('Escape')
        self.assertAlmostEqual(y, p.evaluate('scrollY'), delta=3)

    def test_responsive_and_accessibility(self):
        self.open(CHAPTER)
        p = self.page
        p.keyboard.press('Tab')
        self.assertEqual(p.evaluate('document.activeElement.className'), 'skip-link')
        p.keyboard.press('Enter')
        self.assertEqual(p.evaluate('document.activeElement.id'), 'main')
        for width in (841, 840, 800, 390, 320):
            p.set_viewport_size({'width': width, 'height': 844})
            p.wait_for_timeout(90)
            self.assertLess(p.locator('.prose h1').first.bounding_box()['y'], 220)
            self.assertEqual(p.locator('.mobile-dock').is_visible(), width <= 840)
        p.click('.mobile-dock [data-open=font-menu]')
        for _ in range(6):
            p.click('#font-up')
        expect(p.locator('#font-up')).to_be_disabled()
        bounds = p.locator('#font-menu').bounding_box()
        self.assertTrue(bounds['x'] >= 0 and bounds['x'] + bounds['width'] <= 320)
        self.shot('large-type')
        p.keyboard.press('Escape')
        p.evaluate('scrollTo(0, document.body.scrollHeight * .51)')
        p.wait_for_timeout(220)
        y = p.evaluate('scrollY')
        p.click('.mobile-dock [data-nav=outline]')
        expect(p.locator('#nav-panel [aria-current=location]')).to_be_in_viewport()
        self.shot('mobile-outline')
        p.keyboard.press('Escape')
        self.assertAlmostEqual(y, p.evaluate('scrollY'), delta=4)
        p.click('.mobile-dock [data-nav=search]')
        expect(p.locator('#nav-panel .search')).to_be_focused()
        p.keyboard.press('Escape')
        self.open(OTHER_BOOK)
        p.locator('main [data-nav=outline]').first.click()
        expect(p.locator('#nav-panel')).to_be_visible()
        p.keyboard.press('Escape')
        self.open('/')
        self.assertLessEqual(p.evaluate('document.documentElement.scrollWidth'), 320)

    def test_storage_and_fallback_highlights(self):
        p = self.page
        p.add_init_script("""
          for (const name of ["localStorage","sessionStorage"]) Object.defineProperty(window, name, {
            get: () => { throw new DOMException("blocked", "SecurityError") } });
          Object.defineProperty(window, "Highlight", { value: undefined });
        """)
        self.open('/')
        self.find('数字签名')
        p.locator('#results-list a').first.click()
        expect(p.locator('mark[data-reader-mark="active-match"]').first).to_have_text('数字签名')
        p.click('.font-toggle')
        p.click('#font-up')
        expect(p.locator('.storage-warning')).to_be_visible()
        p.keyboard.press('Escape')
        self.open(ARTICLE)
        self.find('FDE', '.search')
        p.locator('.document-result').first.click()
        expect(p.locator('mark[data-reader-mark="active-match"]').first).to_be_visible()
        p.click('[data-find="close"]')
        expect(p.locator('mark[data-reader-mark]')).to_have_count(0)

    def test_background_chapter_does_not_replace_reading_position(self):
        self.open(CHAPTER)
        p = self.page
        p.evaluate('scrollTo(0, 4400)')
        p.wait_for_function("""() => JSON.parse(localStorage.getItem(
            'reading-room:progress:database-system-concepts-7e'))?.progress > 0""")
        saved = position(p)

        other = self.new_page()
        # Headless browsers treat every tab as foreground. Simulate a Cmd-click
        # into a tab that has not been seen and can be closed before activation.
        other.add_init_script("""Object.defineProperty(document, "hidden", {
            configurable: true, value: true
        })""")
        other.goto(self.base + BOOK + 'pages/ch06.html')
        other.wait_for_selector('html.enhanced', state='attached')
        other.wait_for_timeout(650)
        self.assertEqual(position(other), saved)
        other.evaluate("""() => {
            Object.defineProperty(document, "hidden", {value: false});
            document.dispatchEvent(new Event("visibilitychange"));
        }""")
        other.wait_for_function("""() => JSON.parse(localStorage.getItem(
            'reading-room:progress:database-system-concepts-7e'))?.page === 'ch06'""")
        other.close()

    def test_progress_repeated_formula_and_bookmark(self):
        self.open(BOOK + 'pages/ch06.html')
        p = self.page
        y = p.evaluate("""() => {
            const repeated = document.querySelectorAll('[id="652"] ~ p')[7];
            const y = scrollY + repeated.getBoundingClientRect().top - innerHeight * .31 + 8;
            window.scrollTo(0, y);
            return Math.round(y);
        }""")
        p.wait_for_timeout(500)
        saved = position(p)
        self.assertEqual((saved['anchor'], saved['offset']), ('652', 8))
        p.click('[data-bookmark]:visible')
        self.open('/')
        p.locator('[data-id="database-system-concepts-7e"] .book-link').click()
        p.wait_for_url('**/ch06.html')
        p.wait_for_timeout(400)
        self.assertAlmostEqual(p.evaluate('scrollY'), y, delta=5)
        p.evaluate('scrollTo(0, 0)')
        p.click('.notes-toggle')
        p.locator('.note-card').first.get_by_text('编辑').click()
        p.fill('#note-text', '这条公式下次要接着读')
        p.click('#note-edit [type=submit]')
        p.select_option('#note-kind', 'bookmark')
        expect(p.locator('.note-card')).to_have_count(1)
        link = p.locator('.note-card a').first
        other = self.new_page()
        other.goto(link.get_attribute('href'))
        other.wait_for_function('scrollY > 1000')
        other.wait_for_timeout(300)
        self.assertAlmostEqual(other.evaluate('scrollY'), y, delta=5)
        other.close()

    def test_latest_query_and_failed_request_recovery(self):
        p = self.page
        self.open(CHAPTER)
        index = '**/database-system-concepts-7e/search.json*'
        requests = []

        def change_query(route):
            requests.append(route.request.url)
            p.fill('.search', '数字签名')
            p.wait_for_timeout(220)
            route.continue_()

        p.route(index, change_query)
        p.fill('.search', '事务')
        expect(p.locator('.document-result').first).to_contain_text('9.9.3.1')
        self.assertEqual(len(requests), 1)
        self.assertNotIn('第 17 章 事务', p.locator('.search-results').inner_text())
        p.unroute(index)
        p.fill('.search', '事务')
        p.press('.search', 'Enter')
        p.wait_for_url('**/ch17.html*')
        p.add_init_script("""localStorage.setItem("reading-room:last-opened", "{broken");
            localStorage.setItem("reading-room:progress:database-system-concepts-7e", '{"id": "bad"}');""")
        self.open('/')
        p.select_option('#search-scope', 'database-system-concepts-7e')

        def clear_then_fail(route):
            p.fill('#search', '')
            route.fulfill(status=503, body='unavailable')

        p.route(index, clear_then_fail, times=1)
        p.fill('#search', '数字签名')
        expect(p.locator('#search')).to_have_value('')
        p.wait_for_timeout(220)
        expect(p.locator('#document-results')).to_be_hidden()
        expect(p.locator('#retry-search')).to_be_hidden()
        p.route(index, lambda route: route.fulfill(status=503, body='unavailable'), times=1)
        p.fill('#search', 'SQL')
        expect(p.locator('#retry-search')).to_be_visible()
        p.click('#retry-search')
        expect(p.locator('#retry-search')).to_be_hidden()
        p.wait_for_function("""document.querySelector("#search-status").textContent.includes("找到")
            && !document.querySelector("#search-status").textContent.includes("正在")""")
        expect(p.locator('#results-list a').first).to_contain_text('SQL')
        expect(p.locator('#retry-search')).to_be_hidden()

    def test_independent_source_navigation_and_retry(self):
        # Use controlled public-format HTML here. The check is repeatable without the upstream servers.
        p = self.page
        seen = []
        source = 'https://yus3nable.github.io/programmer-self-cultivation-reading/'
        sample = """<article class="md-content__inner"><h1>示例章节</h1>
          <div class="book-prose"><p>测试文本</p><h2 id="1141-glibc">11.4.1</h2>
          <p>入口 __do_global_ctor_aux 的作用</p><pre>void init() {}</pre>
          <p hidden>不属于正文</p><a href="11.3.html">上一节</a>
          <script>document.title="不属于正文"</script></div></article>"""

        def external(route):
            seen.append(route.request.url)
            route.fulfill(
                status=503 if len(seen) == 1 else 200,
                body=sample,
                headers={'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/html'},
            )

        p.route(source + '**', external)
        path = '/read/programmer-self-cultivation-reading/?page=chapters/11/sections/11.4.html'
        p.goto(self.base + path)
        expect(p.locator('#source-status')).to_contain_text('重试')
        self.assertEqual(
            p.locator('#original-page').get_attribute('href'), source + 'chapters/11/sections/11.4.html'
        )
        p.locator('#source-status button').click()
        expect(p.locator('.prose')).to_contain_text('__do_global_ctor_aux')
        self.assertNotIn('不属于正文', p.title())
        self.assertNotIn('不属于正文', p.locator('.prose').inner_text())
        p.click('.code-tools button:last-child')
        self.assertEqual(p.evaluate('window.copied'), 'void init() {}')
        self.find('__do_global_ctor_aux', '.search')
        p.locator('.document-result').first.click()
        p.wait_for_selector('.find-bar:visible')
        self.assertEqual(highlight(p, 'active-match')['text'], '__do_global_ctor_aux')
        p.locator('.prose a', has_text='上一节').click()
        p.wait_for_url('**/*11.3.html*')
        expect(p.locator('.prose')).to_contain_text('示例章节')
        self.assertEqual(seen[-1], source + 'chapters/11/sections/11.3.html')

    def test_no_script(self):
        context = self.browser.new_context(
            java_script_enabled=False, viewport={'width': 390, 'height': 844}
        )
        self.addCleanup(context.close)
        p = context.new_page()
        p.goto(self.base + '/')
        items = json.loads((options.docs / 'assets/catalog.json').read_text(encoding='utf-8'))
        self.assertEqual(p.locator('.book-link').count(), len(items))
        expect(p.locator('button:visible, input:visible')).to_have_count(0)
        p.goto(self.base + CHAPTER)
        expect(p.locator('button:visible, input:visible')).to_have_count(0)
        self.assertLess(p.locator('.prose h1').first.bounding_box()['y'], 240)
        p.locator('#reader-nav summary').click()
        expect(p.locator('#reader-nav [aria-current=page]')).to_be_visible()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--docs', type=Path, default=ROOT / 'docs')
    parser.add_argument('--browser', choices=['chrome', 'chromium', 'firefox', 'webkit'], default='chrome')
    parser.add_argument('--screenshots', type=Path)
    options, cases = parser.parse_known_args()
    if options.screenshots:
        options.screenshots.mkdir(parents=True, exist_ok=True)
    unittest.main(argv=[__file__, *cases], verbosity=2)
