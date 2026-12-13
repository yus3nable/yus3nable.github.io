import { element, loadJSON, showDialog, isTyping, notice } from "./shared.js?v=64f78769065f93a1";
import { fragmentId, readerURL, samePage } from "./storage.js?v=64f78769065f93a1";
import { lastBefore } from "./position.js?v=64f78769065f93a1";
import { bindQuery, rankRows, resultLink, resultList, sortMatches } from "./search.js?v=64f78769065f93a1";
import { findOccurrences, wordIndex } from "./text.js?v=64f78769065f93a1";

function chapterLinks(headings, base) {
  const list = element("ul", null, "chapter-sections");
  let nested = null;
  for (const [key, title, level] of headings) {
    const li = element("li");
    const a = element("a", title);
    a.href = base + "#" + encodeURIComponent(key);
    li.append(a);
    if (level === 3 && list.lastElementChild) {
      if (!nested) {
        nested = element("ul");
        list.lastElementChild.append(nested);
      }
      nested.append(li);
    } else {
      nested = null;
      list.append(li);
    }
  }
  return list;
}

export function initNavigation(info) {
  const nav = document.getElementById("reader-nav");
  const panel = document.getElementById("nav-panel");
  const side = nav.parentElement;
  const input = nav.querySelector(".search");
  const outline = nav.querySelector("details");
  const base = new URL(input.dataset.prefix || "./", location.href);
  const currentPage = nav.querySelector('[aria-current="page"]');
  const sectionLinks = new Map(
    Array.from(nav.querySelectorAll("[data-section-id]"), (link) => [link.dataset.sectionId, link]),
  );
  const compact = matchMedia("(max-width: 840px)");
  let active,
    manualUntil = 0,
    reader;
  const mobile = () => compact.matches || document.documentElement.dataset.immersive === "true";

  function ensureVisible(target, force = false) {
    if (!target || !nav.clientHeight || !outline?.open || (!force && performance.now() < manualUntil))
      return;
    const rect = target.getBoundingClientRect(),
      box = nav.getBoundingClientRect();
    const margin = nav.querySelector(".search-input").offsetHeight + 12;
    if (rect.top < box.top + margin || rect.bottom > box.bottom - 10)
      nav.scrollTop += rect.top - box.top - Math.max(margin, nav.clientHeight * 0.32);
  }
  for (const event of ["wheel", "touchstart", "pointerdown", "keydown"])
    nav.addEventListener(
      event,
      () => {
        manualUntil = performance.now() + 3000;
      },
      { passive: true },
    );

  function markCurrent(heading, headings) {
    let index = heading ? headings.indexOf(heading) : -1;
    while (index >= 0 && !sectionLinks.has(headings[index].id)) index--;
    const target = index >= 0 ? sectionLinks.get(headings[index].id) : null;
    if (target === active) return;
    active?.removeAttribute("aria-current");
    active = target;
    active?.setAttribute("aria-current", "location");
    ensureVisible(active || currentPage);
  }

  let compactLayout;
  function adapt() {
    if (compactLayout === mobile()) return;
    compactLayout = mobile();
    if (!compactLayout && panel.open) panel.close();
    if (outline) outline.open = !compactLayout;
    if (!compactLayout) requestAnimationFrame(() => ensureVisible(active || currentPage, true));
  }
  function open(mode) {
    if (mobile() && !panel.open) {
      panel.append(nav);
      panel.querySelector("h1").textContent = mode === "search" ? "搜索" : "目录";
      showDialog(panel);
    }
    if (mode === "search") input.focus();
    else {
      if (outline) outline.open = true;
      if (input.value) {
        input.value = "";
        input.dispatchEvent(new Event("input"));
      }
      requestAnimationFrame(() => {
        ensureVisible(active || currentPage, true);
        (active || currentPage || nav).focus({ preventScroll: true });
      });
    }
  }
  panel.addEventListener("close", () => {
    if (panel.open) return;
    side.append(nav);
    if (outline) outline.open = !mobile();
  });
  compact.addEventListener("change", adapt);
  document.addEventListener("afterlayout", adapt);
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-nav]");
    if (trigger) {
      event.preventDefault();
      open(trigger.dataset.nav);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.isComposing || document.querySelector("dialog[open]")) return;
    if (
      (event.key === "/" && !isTyping(event.target)) ||
      ((event.ctrlKey || event.metaKey) && event.key === "k")
    ) {
      event.preventDefault();
      open("search");
    }
  });

  for (const toggle of nav.querySelectorAll(".chapter-toggle[data-chapter]")) {
    toggle.hidden = false;
    toggle.addEventListener("click", async () => {
      const content = document.getElementById(toggle.getAttribute("aria-controls"));
      const expanding = content.hidden;
      toggle.setAttribute("aria-expanded", String(expanding));
      content.hidden = !expanding;
      if (!expanding || content.childElementCount) return;
      try {
        const data = await loadJSON(new URL("outline.json?v=" + info.outlineVersion, base));
        if (!content.childElementCount)
          content.append(chapterLinks(data[toggle.dataset.chapter], toggle.previousElementSibling.href));
      } catch (error) {
        console.warn(error);
        content.hidden = true;
        toggle.setAttribute("aria-expanded", "false");
        toggle.title = "加载失败，点击重试";
        notice("章节目录加载失败，可直接打开该章。");
      }
    });
  }
  nav.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link || link.classList.contains("document-result") || event.metaKey || event.ctrlKey) return;
    if (panel.open) panel.close();
    const url = new URL(link.href);
    if (samePage(url) && url.hash) {
      reader.position.remember();
      manualUntil = 0;
    } else if (!samePage(url)) {
      reader.position.remember(
        link.dataset.page || link.closest("li")?.querySelector(".chapter-row")?.dataset.page || "",
      );
    }
  });
  adapt();
  return {
    markCurrent,
    attach(context) {
      reader = context;
      return initReaderSearch(reader, nav, panel, base, () =>
        ensureVisible(active || currentPage, true),
      );
    },
  };
}

function initReaderSearch(reader, nav, panel, base, revealCurrent) {
  const { info, map, position } = reader;
  const input = nav.querySelector(".search");
  const content = nav.querySelector(".search-content");
  const status = nav.querySelector(".search-status");
  const retry = nav.querySelector(".retry");
  const outline = nav.querySelector("details");
  const bar = document.querySelector(".find-bar");
  const count = bar.querySelector(".find-count");
  const scope = nav.querySelector(".scope-switch");
  const switchers = scope.querySelectorAll("button");
  const currentPage = info.route;
  let localOnly = info.single;
  let spans = [],
    selected = -1;

  function setFindBarHidden(hidden) {
    if (bar.hidden === hidden) return;
    // In focus mode the header only occupies space while a search is active.
    const reflow = document.documentElement.dataset.immersive === "true";
    if (reflow) document.dispatchEvent(new Event("beforelayout"));
    bar.hidden = hidden;
    if (reflow) document.dispatchEvent(new Event("afterlayout"));
  }
  function clear() {
    if (spans.length) {
      map.highlight("search-match", []);
      map.highlight("active-match", []);
    }
    spans = [];
    selected = -1;
    setFindBarHidden(true);
  }
  function reveal(index) {
    if (!spans.length) return;
    selected = (index + spans.length) % spans.length;
    const span = spans[selected];
    setFindBarHidden(false);
    count.textContent = `${selected + 1} / ${spans.length}`;
    map.highlight("active-match", [span]);
    map.reveal(span);
  }
  function showMatches(words, id = "", offset = null, preferred = words?.[0]) {
    clear();
    if (!Array.isArray(words) || !preferred || !words.every((word) => typeof word === "string" && word))
      return;
    spans = findOccurrences(map.text, words);
    const start = offset ?? map.startOf(id);
    const nextHeading = position.headings.find((h) => map.startOf(h.id) > start);
    const end = nextHeading && (id || offset != null) ? map.startOf(nextHeading.id) : map.text.length;
    const excerpt = map.text.slice(start, end).toLowerCase();
    // A chapter result includes its heading as context. Prefer the sentence from the excerpt.
    // For a current-page result the user chose a specific line, possibly the heading itself.
    const heading = offset == null && map.getBlock(start)?.matches("h1,h2,h3,h4,h5,h6");
    const body = heading ? excerpt.indexOf("\n") + 1 : 0;
    let at = wordIndex(excerpt, preferred, body);
    if (at < 0 && body) at = wordIndex(excerpt, preferred);
    if (at < 0) at = excerpt.indexOf(preferred);
    let index =
      at < 0
        ? -1
        : spans.findIndex(
            (span) => span.from === start + at && span.to - span.from === preferred.length,
          );
    if (index < 0) index = spans.findIndex((span) => span.from >= start && span.from < end);
    if (!spans.length || index === -1) {
      const target = document.getElementById(id);
      if (target) target.scrollIntoView();
      else if (!id) window.scrollTo(0, 0);
      return;
    }
    map.highlight("search-match", spans);
    reveal(index);
  }
  bar.addEventListener("click", (event) => {
    const control = event.target.closest("[data-find]");
    if (!control) return;
    if (control.dataset.find === "close") clear();
    else reveal(selected + Number(control.dataset.find));
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !event.isComposing && !document.querySelector("dialog[open]")) {
      if (event.target === input && input.value) {
        event.preventDefault();
        input.value = "";
        update();
      } else if (!bar.hidden) clear();
    }
  });

  function navigate(event, url, match) {
    if (panel.open) panel.close();
    if (samePage(url)) {
      event.preventDefault();
      position.remember();
      if (url.href !== location.href) history.pushState(null, "", url);
      showMatches(match.words, fragmentId(url), match.row.offset, match.anchor);
    } else {
      const next = nav.querySelectorAll(".chapter-row > a");
      const link = Array.from(next).find(
        (link) => link.pathname === url.pathname || link.pathname === url.pathname + "index.html",
      );
      position.remember(
        info.external ? match.row.route.split("#")[0] : link?.parentElement.dataset.page || "",
      );
    }
  }
  const list = resultList(
    nav.querySelector(".search-results"),
    nav.querySelector(".show-more"),
    (match) =>
      resultLink(match, info.external ? (route) => readerURL("./", route, base) : base, navigate),
  );

  // A local result points to a particular paragraph even when a section repeats the term.
  function localMatches(words) {
    const matches = [];
    let offset = 0;
    for (const text of map.text.split("\n")) {
      const low = text.toLowerCase();
      if (words.every((word) => low.includes(word))) {
        const heading =
          position.headings[lastBefore(position.headings, offset, (h) => map.startOf(h.id))];
        matches.push({
          row: {
            title: heading?.section || info.title,
            text,
            offset,
            route: currentPage + (heading ? "#" + heading.id : ""),
          },
          anchor: words[0],
          words,
        });
      }
      offset += text.length + 1;
    }
    return matches;
  }
  async function search(words, current) {
    list.clear();
    clear();
    retry.hidden = true;
    content.hidden = !words.length;
    if (outline) outline.hidden = !!words.length;
    nav.scrollTop = 0;
    if (!words.length) {
      requestAnimationFrame(revealCurrent);
      return;
    }
    status.textContent = "正在查找…";
    try {
      let matches;
      if (localOnly) matches = localMatches(words);
      else {
        const rows = await loadJSON(input.dataset.index);
        if (!current()) return;
        matches = sortMatches(rankRows(rows, words));
      }
      status.textContent = matches.length ? `找到 ${matches.length} 处匹配` : "没有找到匹配内容";
      list.update(matches);
    } catch (error) {
      if (!current()) return;
      console.warn(error);
      status.textContent = "全文加载失败，可重试或查找本章。";
      retry.hidden = false;
    }
  }

  const update = bindQuery(input, search);
  retry.addEventListener("click", () => update());
  scope.hidden = info.single;
  switchers.forEach((control) =>
    control.addEventListener("click", () => {
      localOnly = control.dataset.scope === "chapter";
      switchers.forEach((button) => button.setAttribute("aria-pressed", String(button === control)));
      update();
    }),
  );
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      update(0, () => nav.querySelector(".document-result")?.click());
    }
  });
  return { showMatches };
}
