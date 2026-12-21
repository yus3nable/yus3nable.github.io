import { progress, readerURL, saveProgress, session, validLocation } from "./storage.js?v=ade99d7ea2cb4d28";
import { notice, siteRoot } from "./shared.js?v=ade99d7ea2cb4d28";

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function lastBefore(items, boundary, top = (item) => item.top) {
  let low = 0,
    high = items.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (top(items[mid]) <= boundary) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

export function restoreBlock(blocks, stored) {
  if (!blocks.length) return null;
  const exact = stored.blockId && blocks.find((block) => block.id === stored.blockId);
  if (exact) return exact;
  const sameSection = blocks.filter((block) => block.anchor === stored.anchor);
  const offset = stored.offset ?? 0;
  if (stored.preview) {
    if (sameSection[offset]?.preview === stored.preview) return sameSection[offset];
    // Formulae and code often repeat within a section, even without content edits.
    let nearest,
      distance = Infinity;
    sameSection.forEach((block, index) => {
      if (block.preview === stored.preview && Math.abs(index - offset) < distance) {
        nearest = block;
        distance = Math.abs(index - offset);
      }
    });
    if (nearest) return nearest;
    const moved = blocks.find((block) => block.preview === stored.preview);
    if (moved) return moved;
  }
  return sameSection[offset] || sameSection[0] || null;
}

export function createPosition(article, info, onSection) {
  const headings = [];
  const blocks = [];
  let section = "",
    anchor = "",
    offset = 0;
  for (const node of article.children) {
    if (node.hidden || node.matches("script,style,button,[data-ignore]")) continue;
    const heading = /^H[2-6]$/.test(node.tagName);
    if (heading) {
      section = node.textContent.trim();
      anchor = node.id;
      offset = 0;
    }
    const block = {
      node,
      id: node.id,
      anchor,
      section,
      offset: offset++,
      preview: (node.querySelector(".code-tools + pre") || node).textContent.trim().slice(0, 72),
    };
    blocks.push(block);
    if (heading) headings.push(block);
  }
  const bar = document.querySelector(".read-progress div");
  const back = document.querySelector("#back-to-reading");
  const returnKey = "return:" + info.id;
  let writing = false,
    dirty = false,
    warned = false,
    raf = 0,
    timer,
    layoutBefore;
  let previous = session.read(returnKey);
  if (
    !validLocation(previous) ||
    previous.forPage !== info.page ||
    Date.now() - previous.updated > 3600000
  )
    previous = null;
  let lastId;
  const marker = () => Math.min(innerHeight * 0.31, 250);
  function measure() {
    for (const item of blocks) {
      const rect = item.node.getBoundingClientRect();
      item.top = rect.top + scrollY;
      item.height = rect.height;
    }
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      block.gap = Math.max(0, (blocks[i + 1]?.top || 0) - block.top - block.height);
    }
  }
  function fraction() {
    const length = document.documentElement.scrollHeight - innerHeight;
    return length > 0 ? clamp(scrollY / length, 0, 1) : 0;
  }
  function snapshot() {
    if (blocks[0]?.top == null) measure();
    const y = scrollY + marker();
    const block = blocks[Math.max(0, lastBefore(blocks, y))];
    return {
      id: info.id,
      book: info.book,
      title: info.title,
      page: info.page,
      route: info.route,
      version: info.version,
      single: info.single,
      updated: Date.now(),
      progress: fraction(),
      section: block?.section || "",
      anchor: block?.anchor || "",
      blockId: block?.id || "",
      offset: block?.offset || 0,
      preview: block?.preview || "",
      within: block ? clamp((y - block.top) / Math.max(block.height, 1), -0.5, 1) : 0,
      // Whitespace before the next heading does not scale with a paragraph's line count.
      gap: block?.gap ? clamp((y - block.top - block.height) / block.gap, 0, 1) : 0,
    };
  }
  function restore(record) {
    if (!record || record.route !== info.route) return;
    measure();
    const block = restoreBlock(blocks, record);
    const length = document.documentElement.scrollHeight - innerHeight;
    const ratio = clamp(Number(record.progress) || 0, 0, 1);
    let target = length * ratio;
    if (block && ratio > 0 && ratio < 1) {
      const within = clamp(Number(record.within) || 0, -0.5, 1.5);
      const gap = clamp(Number(record.gap) || 0, 0, 1);
      target = block.top + block.height * within + block.gap * gap - marker();
    }
    window.scrollTo(0, target);
    update();
  }
  function persist() {
    clearTimeout(timer);
    if (!writing || !dirty || !blocks.length) return;
    dirty = false;
    if (!saveProgress(snapshot()) && !warned) {
      warned = true;
      notice("浏览器无法保存阅读位置，阅读功能仍可使用。", 4000);
    }
  }
  function update() {
    raf = 0;
    if (bar) bar.style.transform = `scaleX(${fraction()})`;
    const current = headings[lastBefore(headings, scrollY + marker())];
    if (lastId !== current?.id) {
      lastId = current?.id;
      onSection?.(current, headings);
    }
  }
  function scroll() {
    if (!raf) raf = requestAnimationFrame(update);
    if (writing && !document.hidden) {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(persist, 300);
    }
  }
  const observer = new ResizeObserver(() => {
    measure();
    update();
  });
  observer.observe(article);
  window.addEventListener("resize", () => {
    measure();
    update();
  });
  document.addEventListener("beforelayout", () => {
    layoutBefore = snapshot();
  });
  document.addEventListener("afterlayout", () => {
    restore(layoutBefore);
    layoutBefore = null;
  });
  window.addEventListener("scroll", scroll, { passive: true });
  window.addEventListener("pagehide", persist);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) persist();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      measure();
      scroll();
    }
  });

  function remember(forPage = info.page) {
    previous = { ...snapshot(), forPage, hash: location.hash };
    session.write(returnKey, previous);
    if (back) back.hidden = forPage !== info.page;
  }
  if (back) back.hidden = !previous;
  back?.addEventListener("click", () => {
    if (!previous) return;
    session.set(returnKey, null);
    back.hidden = true;
    if (previous.page === info.page) {
      history.replaceState(
        history.state,
        "",
        location.pathname + location.search + (previous.hash || ""),
      );
      restore(previous);
    } else {
      const url = info.external
        ? readerURL(info.reader, previous.route, siteRoot)
        : new URL(
            previous.route,
            new URL(document.querySelector(".search").dataset.prefix || "./", location.href),
          );
      session.write("back-position", previous);
      location.assign(url.href);
    }
    previous = null;
  });
  function trackVisiblePage() {
    writing = true;
    dirty = true;
    timer = setTimeout(persist, 350);
  }
  function start() {
    // On a fresh visit the initial ResizeObserver notification measures the finished
    // layout. Only an immediate restore needs synchronous geometry during startup.
    const saved = progress(info.id);
    const returning = session.read("back-position");
    if (validLocation(returning) && returning.page === info.page && returning.id === info.id) {
      session.set("back-position", null);
      restore(returning);
    } else if (
      !location.hash &&
      performance.getEntriesByType("navigation")[0]?.type !== "back_forward"
    ) {
      if (saved?.page === info.page) restore(saved);
    }
    // Opening a chapter in a background tab must not replace the page being read.
    if (document.hidden) document.addEventListener("visibilitychange", trackVisiblePage, { once: true });
    else trackVisiblePage();
  }
  return { headings, snapshot, restore, remember, start, measure, persist };
}
