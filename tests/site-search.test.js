import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { siteRoot } from "../src/shared.js";
import { rankRows, searchLibrary, selectSources, sortMatches, tokensFor } from "../src/search.js";

const docs = process.env.READING_DOCS || fileURLToPath(new URL("docs/", siteRoot));
const headers = new URL("assets/search-index.json", siteRoot);
const data = async (path) => JSON.parse(await readFile(join(docs, path.split("?")[0]), "utf8"));
const identity = (matches) => matches.map(({ row, item, score }) => [item.id, row.route, score]);

test("构建产物的快速搜索与逐段扫描一致，分片出错后仍可完整搜索", async (t) => {
  const items = await data("assets/catalog.json");
  const { filter } = await data("assets/search-index.json");
  const rows = new Map(await Promise.all(items.map(async (item) => [item.id, await data(item.search)])));
  const loaded = [];
  const warnings = [];
  let reject = "";
  t.mock.method(console, "warn", (message) => warnings.push(message));
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = relative(fileURLToPath(siteRoot), fileURLToPath(url));
    assert.ok(!path.startsWith(".."));
    loaded.push(path);
    if (reject && path.includes(reject)) return new Response("", { status: 503 });
    return new Response(await readFile(join(docs, path)));
  });
  globalThis.requestAnimationFrame = (callback) => setTimeout(callback, 1);
  globalThis.cancelAnimationFrame = clearTimeout;
  t.after(() => {
    delete globalThis.requestAnimationFrame;
    delete globalThis.cancelAnimationFrame;
  });

  async function compare(query) {
    const { candidates, words } = selectSources(items, tokensFor(query));
    const expected = sortMatches(candidates.flatMap((item) => rankRows(rows.get(item.id), words, item)));
    let final;
    await searchLibrary({
      candidates,
      words,
      headers,
      current: () => true,
      display(matches, done, failures) {
        if (done) final = { matches, failures };
      },
    });
    assert.deepEqual(final.failures, [], query);
    assert.deepEqual(identity(final.matches), identity(expected), query);
  }

  await compare("数字签名");
  const database = items.find((item) => item.id === "database-system-concepts-7e");
  if (items.length > 1 && database && filter?.parts.some(([id]) => id === database.id)) {
    assert.ok(loaded.some((path) => path.includes("/parts/")));
    assert.ok(!loaded.includes(database.search.split("?")[0]));
  }
  for (const query of [
    "FDE",
    "__do_global_ctor_aux",
    "transaction",
    "南京大学 系统调用",
    "程序员的自我修养 glibc",
    "不存在的词组999",
    "人类反馈",
  ]) {
    await compare(query);
  }
  assert.deepEqual(warnings, []);
  if (filter && items.length > 1 && items.some((item) => !loaded.includes(item.search.split("?")[0]))) {
    reject = "/map/";
    await compare("查询优化器与运行时逻辑");
    assert.ok(warnings.some((message) => message.includes("快速检索不可用")));
    reject = "";
  }
  for (const query of ["SQL", "C++", "OS 进程", "OSTEP 锁", "AI", "数据库 事务", "锁", "数字签名"])
    await compare(query);
});
