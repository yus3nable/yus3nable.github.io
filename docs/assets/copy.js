import { button, element, notice } from "./shared.js?v=64f78769065f93a1";

export function sectionMarkdown(payload, id) {
  const start = payload.chunks.findIndex((section) => section.id === id);
  if (start < 0) throw Error("找不到对应小节");
  const parts = [];
  const refs = new Set();
  for (let i = start; i < payload.chunks.length; i++) {
    const chunk = payload.chunks[i];
    if (i > start && chunk.level <= payload.chunks[start].level) break;
    parts.push(chunk.text);
    chunk.refs?.forEach((ref) => refs.add(ref));
  }
  for (const key of refs) {
    if (Object.hasOwn(payload.notes, key)) parts.push(payload.notes[key]);
  }
  return parts.join("\n\n");
}

export async function copyText(control, getText, message, feedback = notice) {
  clearTimeout(control.feedbackTimer);
  delete control.dataset.copyState;
  try {
    const text = getText();
    if (!text) throw Error("复制内容为空");
    await navigator.clipboard.writeText(text);
    control.dataset.copyState = "copied";
    feedback(message);
  } catch (error) {
    console.warn("复制失败", error);
    control.dataset.copyState = "error";
    feedback("复制失败，请重试或手动选择文字。");
  } finally {
    control.feedbackTimer = setTimeout(() => {
      delete control.dataset.copyState;
    }, 1800);
  }
}

function fromPage(article, headings, index) {
  const start = headings[index];
  const next = headings.slice(index + 1).find((node) => node.tagName <= start.tagName);
  const range = document.createRange();
  range.setStartBefore(start);
  if (next) range.setEndBefore(next);
  else range.setEnd(article, article.childNodes.length);
  const box = element("div");
  box.append(range.cloneContents());
  box
    .querySelectorAll(
      "button, [hidden], .headerlink, [data-ignore], script, style, .md-content__button, .reader-actions, .reading-detail, .reading-mode",
    )
    .forEach((node) => node.remove());
  box
    .querySelectorAll("img")
    .forEach((img) => img.replaceWith(document.createTextNode(`\n![${img.alt}](${img.src})\n`)));
  box.style.cssText = "position:fixed;left:-10000px;top:0;width:800px";
  document.body.append(box);
  try {
    return box.innerText.trim();
  } finally {
    box.remove();
  }
}

function copier(control, target, handler) {
  if ("commandForElement" in HTMLButtonElement.prototype && target.id) {
    control.setAttribute("commandfor", target.id);
    control.setAttribute("command", "--copy");
    target.addEventListener("command", (event) => {
      if (event.command === "--copy" && event.source === control) handler();
    });
  } else control.addEventListener("click", handler);
}

export function initCopy(article, source, feedback = notice) {
  const data = document.querySelector(".section-copy-data");
  const selector = data ? "h2,h3,h4,h5,h6" : "h1,h2,h3,h4,h5,h6";
  const headings = Array.from(article.querySelectorAll(selector));
  let payload;
  headings.forEach((heading, index) => {
    if (heading.querySelector(".copy-section")) return;
    const title = heading.textContent.replace(/¶$/, "").trim();
    const control = element("button", null, "copy-section");
    control.type = "button";
    control.setAttribute("aria-label", `复制“${title}”小节`);
    control.title = "复制小节";
    control.dataset.copySection = heading.id || String(index);
    control.append(element("span", null, "copy-symbol"));
    heading.append(control);
    copier(control, heading, () =>
      copyText(
        control,
        () => {
          const text = data
            ? sectionMarkdown((payload ??= JSON.parse(data.textContent)), heading.id)
            : fromPage(article, headings, index);
          const url = new URL(source);
          if (heading.id) url.hash = heading.id;
          return document.documentElement.dataset.cite === "true"
            ? text + `\n\n[${document.title} · ${title}](${url.href})`
            : text;
        },
        "本小节已复制",
        feedback,
      ),
    );
  });
  const scrollable = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target.scrollWidth > target.clientWidth + 1) target.tabIndex = 0;
      else target.removeAttribute("tabindex");
    }
  });
  article.querySelectorAll("pre,table").forEach((node) => scrollable.observe(node));
  let preference = document.documentElement.dataset.wrap;
  document.addEventListener("afterlayout", () => {
    if (document.documentElement.dataset.wrap === preference) return;
    preference = document.documentElement.dataset.wrap;
    for (const box of article.querySelectorAll(".code-box")) {
      delete box.dataset.wrap;
      box.querySelector(".code-tools [aria-pressed]").setAttribute("aria-pressed", preference);
    }
  });
  article.querySelectorAll("pre").forEach((pre, index) => {
    if (
      pre.closest(".highlight")?.querySelector(".md-clipboard") ||
      pre.parentElement.matches(".code-box")
    )
      return;
    const box = element("div", null, "code-box");
    const tools = element("div", null, "code-tools");
    tools.dataset.ignore = "";
    const wrap = button("折行", () => {
      const enable = getComputedStyle(pre).whiteSpace !== "pre-wrap";
      box.dataset.wrap = String(enable);
      wrap.setAttribute("aria-pressed", String(enable));
    });
    wrap.setAttribute("aria-pressed", String(document.documentElement.dataset.wrap === "true"));
    const control = element("button", "复制代码");
    control.type = "button";
    pre.id ||= "rr-code-" + index;
    copier(control, pre, () => copyText(control, () => pre.textContent, "代码已复制", feedback));
    tools.append(wrap, control);
    pre.before(box);
    box.append(tools, pre);
  });
}
