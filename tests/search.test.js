import { test } from "node:test";
import assert from "node:assert/strict";
import { bindQuery, excerpt, rankRows, selectSources, sortMatches, tokensFor } from "../src/search.js";
import { createLoader } from "../src/shared.js";
import { findOccurrences, locateQuote } from "../src/text.js";

test("标题完整匹配高于常见子串，中文不需要分词库", () => {
  const rows = Array.from({ length: 20 }, (_, index) => ({ title: "其他" + index, text: "包含事务" }));
  rows.push({ title: "第 17 章 事务", text: "事务管理" });
  const found = sortMatches(rankRows(rows, tokensFor("  事务   事务 ")));
  assert.equal(found.length, 21);
  assert.equal(found[0].row.title, "第 17 章 事务");
  assert.match(excerpt(found[0].row, found[0].anchor), /事务/);
});

test("首选独立英文缩写，保留 C++、std:: 等技术词，必要时可匹配子串", () => {
  const rows = [
    { title: "main", text: "#ifdef a" },
    { title: "AI 访谈", text: "FDE 工程师写 C++ std::string" },
  ];
  for (const query of ["AI", "FDE", "C++", "std::", "AI FDE"]) {
    const matches = sortMatches(rankRows(rows, tokensFor(query)));
    assert.deepEqual(
      matches.map((match) => match.row.title),
      ["AI 访谈"],
      query,
    );
  }
  assert.equal(sortMatches(rankRows(rows.slice(0, 1), ["fde"])).length, 1);
});

test("书名作为范围，范围以外的词才要求在正文中命中", () => {
  const a = { title: "操作系统导论", aliases: ["OSTEP"] };
  const b = { title: "南京大学操作系统" };
  const c = { title: "南京大学生成式软件工程" };
  assert.deepEqual(selectSources([a, b, c], tokensFor("OSTEP 锁")), { candidates: [a], words: ["锁"] });
  assert.deepEqual(selectSources([a, b, c], tokensFor("南京大学 系统调用")), {
    candidates: [b, c],
    words: ["系统调用"],
  });
  assert.deepEqual(selectSources([a, b], ["锁"]), { candidates: [a, b], words: ["锁"] });
});

test("并发请求共享一份结果，失败后释放缓存，允许再次请求", async () => {
  let attempts = 0;
  const load = createLoader(async () => ({ ok: ++attempts > 1, status: 503, json: () => ["恢复"] }));
  const first = load("test");
  assert.equal(load("test"), first);
  await assert.rejects(first, /503/);
  assert.deepEqual(await load("test"), ["恢复"]);
  assert.deepEqual(await load("test"), ["恢复"]);
  assert.equal(attempts, 2);
});

test("清空、连续输入和输入法组词立即让旧结果失效", () => {
  const input = new EventTarget();
  const calls = [];
  const run = bindQuery(input, (terms, current) => calls.push({ terms, current }));
  input.value = "事务";
  run();
  assert.equal(calls[0].current(), true);
  input.value = "数字";
  input.dispatchEvent(new Event("input"));
  assert.equal(calls[0].current(), false);
  input.dispatchEvent(new Event("compositionstart"));
  input.value = "数字签名";
  input.dispatchEvent(new Event("input"));
  assert.equal(calls.length, 1);
  input.dispatchEvent(new Event("compositionend"));
  input.value = "";
  input.dispatchEvent(new Event("input"));
  assert.deepEqual(calls.at(-1).terms, []);
  assert.equal(calls.length, 2);
});

test("同一句出现多次，依据前后文重新挂接划线", () => {
  assert.deepEqual(locateQuote("一甲二三甲四", { quote: "甲", before: "三", after: "四", from: 1 }), {
    from: 4,
    to: 5,
  });
  assert.equal(locateQuote("没有", { quote: "甲" }), null);
  assert.deepEqual(findOccurrences("AI 和 ai 中文", ["ai", "中文"]), [
    { from: 0, to: 2 },
    { from: 5, to: 7 },
    { from: 8, to: 10 },
  ]);
});

test("讲稿拆段后只恢复文字不变且唯一的跨句划线", () => {
  const text = "开头。\n甲。\n乙？\n丙。\n结尾";
  const span = locateQuote(text, { quote: "甲。乙？丙。" });
  assert.equal(text.slice(span.from, span.to), "甲。\n乙？\n丙。");
  assert.equal(locateQuote(text + text, { quote: "甲。乙？丙。" }), null);
  assert.equal(locateQuote(text, { quote: "甲。乙！丙。" }), null);
  assert.equal(locateQuote("甲\n乙", { quote: "甲乙" }), null);
});
