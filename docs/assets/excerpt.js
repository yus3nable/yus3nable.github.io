import { notice } from "./shared.js?v=ade99d7ea2cb4d28";

// Mobile selection handles often stop a few characters short of the saved range.
export function matchingAnnotation(annotations, { from, quote }) {
  const to = from + quote.length;
  const matches = annotations.filter((span) => span.from <= from && to <= span.to);
  return (
    matches.find((span) => span.from === from && span.to === to) ||
    (matches.length === 1 ? matches[0] : null)
  );
}

export function initExcerptTools(reader, notebook) {
  const tools = document.querySelector("#excerpt-tools");
  const mark = tools.querySelector("#highlight-text");
  const annotate = tools.querySelector("#annotate-text");
  let active, timer;

  function hide() {
    clearTimeout(timer);
    tools.hidden = true;
    active = null;
  }

  function show(selection, annotation, tapped = false) {
    const note = annotation?.entries.find((entry) => entry.kind === "note");
    active = { selection, annotation, note, tapped };
    mark.textContent = annotation ? "取消划线" : "划线";
    annotate.textContent = note ? "编辑笔记" : "写笔记";
    tools.hidden = false;
    // Stay clear of the whole underline. For very long passages use the tapped line.
    const bounds = annotation ? reader.map.bounds(annotation) : selection.rect;
    const height = tools.offsetHeight;
    const minTop = 72;
    const maxTop = innerHeight - height - 74;
    const rect =
      bounds.top >= minTop + height + 10 || bounds.bottom + 10 <= maxTop ? bounds : selection.rect;
    const x = rect.left + (rect.width - tools.offsetWidth) / 2;
    const y = rect.top >= minTop + height + 10 ? rect.top - height - 10 : rect.bottom + 10;
    tools.style.left = Math.max(10, Math.min(innerWidth - tools.offsetWidth - 10, x)) + "px";
    tools.style.top = Math.max(8, Math.min(maxTop, y)) + "px";
  }

  function apply(action) {
    if (!active) return;
    const { selection, annotation, note } = active;
    if (selection.quote.length > 20000) {
      notice("选中的文字超过两万字，请缩短选区。");
      return;
    }
    hide();
    window.getSelection()?.removeAllRanges();
    if (action === "note") notebook.annotate(selection, note);
    else if (annotation) notebook.unmark(annotation.entries);
    else notebook.highlight(selection);
  }

  tools.addEventListener("pointerdown", (event) => event.preventDefault());
  mark.addEventListener("click", () => apply("mark"));
  annotate.addEventListener("click", () => apply("note"));
  document.addEventListener("pointerdown", (event) => {
    if (!tools.contains(event.target)) hide();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") hide();
  });
  window.addEventListener("scroll", hide, { passive: true });
  window.addEventListener("resize", hide);
  window.addEventListener("storage", () => {
    if (active?.annotation && !notebook.annotations.includes(active.annotation)) hide();
  });
  document.addEventListener("selectionchange", () => {
    clearTimeout(timer);
    if (window.getSelection()?.isCollapsed) {
      if (!active?.tapped) hide();
      return;
    }
    timer = setTimeout(() => {
      if (document.querySelector("dialog[open]")) return hide();
      const selection = reader.map.selected();
      if (!selection) return hide();
      show(selection, matchingAnnotation(notebook.annotations, selection));
    }, 110);
  });
  reader.article.addEventListener("click", (event) => {
    if (
      event.defaultPrevented ||
      event.target.closest("a,button,input,select,textarea") ||
      !window.getSelection()?.isCollapsed
    )
      return;
    for (const span of notebook.annotations) {
      const selection = reader.map.hitTest(span, event.clientX, event.clientY);
      if (selection) {
        clearTimeout(timer);
        show(selection, span, true);
        return;
      }
    }
  });
}
