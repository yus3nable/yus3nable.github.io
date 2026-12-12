const { test } = require("node:test");
const assert = require("node:assert/strict");

test("目录只选择已到达的最后一个标题，章首不误选", async () => {
  const { lastBefore } = await import("../src/position.js");
  const headings = [{ top: 200 }, { top: 600 }, { top: 602 }];
  assert.equal(lastBefore(headings, 10), -1);
  assert.equal(lastBefore(headings, 200), 0);
  assert.equal(lastBefore(headings, 599), 0);
  assert.equal(lastBefore(headings, 600), 1);
  assert.equal(lastBefore(headings, 990), 2);
  assert.equal(lastBefore([], 400), -1);
});

test("续读优先按原段落，段号变化后按上下文找回", async () => {
  const { restoreBlock } = await import("../src/position.js");
  const intro = { id: "a", preview: "介绍", anchor: "start" };
  const first = { preview: "旧段", anchor: "main" };
  const other = { preview: "新段", anchor: "main" };
  const blocks = [intro, first, other];
  assert.equal(restoreBlock(blocks, { blockId: "a", preview: "旧段" }), intro);
  assert.equal(restoreBlock(blocks, { anchor: "main", offset: 0, preview: "新段" }), other);
  assert.equal(restoreBlock(blocks, { anchor: "main", offset: 1 }), other);
  assert.equal(restoreBlock(blocks, { anchor: "main", offset: 9 }), first);
  assert.equal(restoreBlock(blocks, { anchor: "deleted" }), null);
});

test("一本书内的中文路由和章节锚点往返后保持不变", async () => {
  const { entryURL, readerURL, validRoute } = await import("../src/storage.js");
  const article = { base: "read/a/", local: true };
  assert.equal(
    entryURL(article, { route: "pages/a.html", anchor: "a" }, "http://localhost/").href,
    "http://localhost/read/a/pages/a.html#a",
  );
  const name = "第01章/sections/introduction.html";
  const url = readerURL("read/test/", encodeURI(name) + "#intro", "http://localhost/path/");
  assert.equal(url.pathname, "/path/read/test/");
  assert.equal(url.searchParams.get("page"), name);
  assert.equal(url.hash, "#intro");
  for (const invalid of [
    "//abc/x.html",
    "../index.html",
    "%2e%2e/index.html",
    "javascript:evil",
    "/news.html",
    "http://elsewhere.org/a.html",
    "pages/a.html#text",
    null,
  ]) {
    assert.equal(validRoute(invalid), false, String(invalid));
  }
});

test("同一节有重复的公式时，恢复原位置或编辑后最近的一处", async () => {
  const { restoreBlock } = await import("../src/position.js");
  const blocks = Array.from({ length: 10 }, (_, i) => ({
    anchor: "652",
    preview: i === 3 || i === 8 ? "重复公式" : "其他",
  }));
  const saved = { anchor: "652", offset: 8, preview: "重复公式" };
  assert.equal(restoreBlock(blocks, saved), blocks[8]);
  assert.equal(restoreBlock(blocks, { ...saved, offset: 7 }), blocks[8]);
  assert.equal(restoreBlock(blocks, { ...saved, offset: 4 }), blocks[3]);
});
