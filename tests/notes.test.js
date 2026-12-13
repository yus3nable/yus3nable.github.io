import { test } from "node:test";
import assert from "node:assert/strict";
import {
  annotationGroups,
  exportMarkdown,
  mergeBackup,
  validNote,
  withoutHighlight,
} from "../src/notes.js";
import { matchingAnnotation } from "../src/excerpt.js";
import { fragmentId, jumpURL, takeJump } from "../src/storage.js";

const item = { id: "a", title: "原书", url: "https://example.test/read/a/" };
const note = {
  id: "a",
  uid: "id-1",
  kind: "note",
  title: "第 [1] 章",
  book: "原书",
  route: "pages/item.html",
  anchor: "target",
  text: "测试笔记",
  updated: 1000,
  label: "值得复习",
};
const backup = (notes) => ({ format: "reading-room-v1", progress: [], notes });

test("合并同一条笔记的不同版本，不覆盖新旧内容，也不重复导入", () => {
  const incoming = [
    { ...note, text: "另一个版本", updated: 950 },
    { ...note, id: "removed", uid: "skipped" },
  ];
  const merged = mergeBackup([note], backup(incoming), [item]);
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 1);
  assert.deepEqual(
    merged.notes.map((record) => record.text),
    ["测试笔记", "另一个版本"],
  );
  const again = mergeBackup(merged.notes, backup(incoming), [item]);
  assert.equal(again.added, 0);
  assert.deepEqual(again.notes, merged.notes);
});

test("损坏记录和无效路径在导入前整批拒绝", () => {
  const original = [note];
  for (const broken of [
    null,
    { route: "../missing.html" },
    { updated: -1 },
    { kind: "toString" },
    { text: [] },
    { kind: "highlight" },
    { quote: "缺少定位" },
    { uid: {} },
    { progress: 2 },
  ]) {
    const record = broken && { ...note, ...broken };
    assert.equal(validNote(record), false);
    assert.throws(() => mergeBackup(original, backup([note, record]), [item]), /格式有误/);
    assert.deepEqual(original, [note]);
  }
});

test("Markdown 含出处、分行引用、标签和原始笔记", () => {
  const text = exportMarkdown([{ ...note, quote: "第一行\n第二行", text: "**我的理解**" }], [item]);
  assert.ok(text.includes("[第 \\[1\\] 章](<https://example.test/read/a/pages/item.html#target>)"));
  for (const word of ["值得复习", "> 第一行\n> 第二行", "**我的理解**"]) assert.ok(text.includes(word));
});

test("新标签页无需会话存储，读取后清除临时片段，笔记内容不写入网址", () => {
  const base = new URL("https://example.test/read/book/?page=1.html#段落");
  const state = {
    replaceState(_, __, url) {
      this.url = url.href;
    },
  };
  const search = jumpURL(base, { words: ["函数", "c++"], anchor: "c++", offset: 37 });
  assert.equal(search.search, base.search);
  assert.deepEqual(takeJump(search, state), { words: ["c++", "函数"], offset: 37 });
  assert.equal(state.url, base.href);
  assert.equal(fragmentId(base), "段落");
  const link = jumpURL(base, note);
  assert.equal(decodeURIComponent(link.hash), "#段落~rr~note=id-1");
  assert.deepEqual(takeJump(link, state), { uid: note.uid });
  assert.equal(takeJump(base, state), null);
  assert.equal(takeJump(new URL(base.href + "~rr~note=../foo"), state), null);
  assert.equal(fragmentId(new URL("https://example.test/#%xy")), "");
});
test("取消同一处重复划线，保留笔记、标签、书签和别处相同文字", () => {
  const saved = { ...note, quote: "重复", from: 3, before: "重复 ", after: "" };
  const line = { ...saved, kind: "highlight", uid: "line", text: "", label: "" };
  const other = { ...line, uid: "other", from: 0, before: "", after: " 重复" };
  const bookmark = { ...note, kind: "bookmark", uid: "saved" };
  const entries = [other, saved, line, { ...line, uid: "copy" }, bookmark];
  const groups = annotationGroups("重复 重复", entries);
  assert.equal(groups.length, 2);
  const target = matchingAnnotation(groups, { from: 4, quote: "复" });
  assert.equal(target.entries.length, 3);
  assert.equal(matchingAnnotation(groups, { from: 2, quote: " " }), null);
  assert.equal(matchingAnnotation(groups, { from: 0, quote: "重复 重复" }), null);
  const remaining = withoutHighlight(entries, target.entries, 2000);
  assert.deepEqual(remaining, [other, { ...saved, unmarked: true, updated: 2000 }, bookmark]);
  assert.equal(annotationGroups("重复 重复", remaining).length, 1);
  const imported = mergeBackup([], backup(remaining), [item]);
  assert.deepEqual(imported.notes, remaining);
  assert.deepEqual(mergeBackup([saved], backup(remaining), [item]).notes[0], remaining[1]);
  assert.ok(exportMarkdown(remaining, [item]).includes("测试笔记"));
});

test("独立划线移除后不留下空记录，同位置的标签不会丢失", () => {
  const line = { ...note, quote: "原文", from: 2, before: "", after: "", kind: "highlight", text: "" };
  assert.deepEqual(withoutHighlight([{ ...line, label: "" }], [line]), []);
  const [kept] = withoutHighlight([line], [line]);
  assert.equal(kept.label, "值得复习");
  assert.equal(kept.kind, "note");
  assert.ok(kept.unmarked && validNote(kept));
});
