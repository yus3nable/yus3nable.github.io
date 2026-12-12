const { test } = require("node:test");
const assert = require("node:assert/strict");

const payload = {
  chunks: [
    { id: "intro", text: "## 第一节\n\n正文[^a]。", level: 2, refs: ["a"] },
    { id: "sample", text: "### 示例\n\n```js\nrun();\n```", level: 3, refs: ["a"] },
    { id: "next", text: "## 其他节", level: 2, refs: ["b"] },
  ],
  notes: { a: "[^a]: 同一条注释", b: "[^b]: 无关" },
};

test("父节带子节和一份脚注，不带相邻章节", async () => {
  const { sectionMarkdown } = await import("../src/copy.js");
  assert.equal(
    sectionMarkdown(payload, "intro"),
    payload.chunks[0].text + "\n\n" + payload.chunks[1].text + "\n\n" + payload.notes.a,
  );
  assert.equal(sectionMarkdown(payload, "sample"), payload.chunks[1].text + "\n\n" + payload.notes.a);
  assert.throws(() => sectionMarkdown(payload, "invalid"), /找不到/);
});

test("复制小节后显示成功反馈，再恢复按钮", async (t) => {
  const { copyText } = await import("../src/copy.js");
  const button = { dataset: {} };
  let value, message, clearState;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (text) => {
          value = text;
        },
      },
    },
  });
  t.mock.method(globalThis, "setTimeout", (fn) => {
    clearState = fn;
  });
  await copyText(
    button,
    () => payload.chunks[1].text,
    "已复制",
    (text) => {
      message = text;
    },
  );
  assert.equal(button.dataset.copyState, "copied");
  assert.equal(message, "已复制");
  assert.equal(value, payload.chunks[1].text);
  clearState();
  assert.equal(button.dataset.copyState, undefined);
});

test("剪贴板拒绝时提示失败，保留错误并允许重试", async (t) => {
  const { copyText } = await import("../src/copy.js");
  const button = { dataset: {} };
  const error = new Error("denied");
  let message;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      clipboard: {
        writeText: async () => {
          throw error;
        },
      },
    },
  });
  t.mock.method(console, "warn", () => {});
  await copyText(
    button,
    () => "正文",
    "成功",
    (text) => {
      message = text;
    },
  );
  assert.equal(button.dataset.copyState, "error");
  assert.match(message, /失败/);
  assert.equal(console.warn.mock.calls[0].arguments[1], error);
  navigator.clipboard.writeText = async () => {};
  await copyText(
    button,
    () => "正文",
    "成功",
    (text) => {
      message = text;
    },
  );
  assert.equal(button.dataset.copyState, "copied");
  clearTimeout(button.feedbackTimer);
});
