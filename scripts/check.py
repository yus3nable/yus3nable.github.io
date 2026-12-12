"""Run the release checks on a temporary site before replacing docs/."""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
from pathlib import Path

from build import ROOT, build


def run(*command, **env):
    print('+', *command, flush=True)
    subprocess.run(command, cwd=ROOT, env={**os.environ, **env}, check=True)


def verify(docs: Path, browsers: list[str]):
    tests = sorted(str(path.relative_to(ROOT)) for path in (ROOT / 'tests').glob('*.test.*js'))
    if not tests:
        raise RuntimeError('没有找到 JavaScript 测试')
    run('node', '--test', *tests, READING_DOCS=str(docs))
    for browser in browsers:
        run(sys.executable, 'tests/browser_check.py', '--docs', str(docs), '--browser', browser)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--sync-search', action='store_true', help='刷新三个独立站点的搜索快照')
    parser.add_argument(
        '--browser',
        action='append',
        choices=['chrome', 'chromium', 'webkit', 'firefox'],
        default=[],
        help='运行浏览器验收，可多次指定',
    )
    args = parser.parse_args()
    run(sys.executable, '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_*.py')
    result = build(sync=args.sync_search, verify=lambda docs: verify(docs, args.browser))
    print(
        f'检查通过，已生成 docs/。{result["collections"]} 项资料，{result["checks"]["pages"]} 个本地正文页，'
        f'{result["search_documents"]} 条检索记录。'
    )


if __name__ == '__main__':
    main()
