import { enhance, element, initShared, isTyping, siteRoot } from "./shared.js?v=ade99d7ea2cb4d28";
import { entryURL, local, migrateHistory, progress, readerURL } from "./storage.js?v=ade99d7ea2cb4d28";
import { bindQuery, resultLink, resultList, searchLibrary, selectSources } from "./search.js?v=ade99d7ea2cb4d28";
import { initNotebook } from "./notes.js?v=ade99d7ea2cb4d28";

const byId = (id) => document.getElementById(id);
const libraryData = byId("library-data");
const library = JSON.parse(libraryData.textContent);
const search = byId("search");
const scope = byId("search-scope");
const status = byId("search-status");
const results = byId("document-results");
const empty = byId("empty-state");
const retry = byId("retry-search");
const cards = Array.from(document.querySelectorAll(".collection"));
const filters = Array.from(document.querySelectorAll("[data-filter]"));
const view = byId("view-mode");
let filter = "全部";

function readingLink(item, entry) {
  if (!entry) return new URL(item.reader, siteRoot);
  const url = entryURL(item, entry, siteRoot);
  if (entry.page) url.hash = "";
  return url;
}

function renderRecent() {
  const records = [];
  for (const card of cards) {
    const item = library.find((it) => it.id === card.dataset.id);
    const entry = progress(item.id);
    const link = card.querySelector(".book-link");
    const url = readingLink(item, entry);
    link.href = url;
    link.querySelector(".read-link").firstChild.textContent = entry ? "继续阅读" : "开始阅读";
    const spot = card.querySelector(".reading-spot");
    spot.hidden = !entry;
    if (entry) {
      spot.textContent = "上次读到 · " + (entry.section || entry.title);
      records.push({ item, entry, url });
    }
  }
  records.sort((a, b) => b.entry.updated - a.entry.updated);
  const container = byId("recent-items");
  byId("continue-reading").hidden = !records.length;
  const collapsed = local.get("recent-collapsed") === "yes";
  byId("dismiss-continue").textContent = collapsed ? "展开" : "收起";
  byId("dismiss-continue").setAttribute("aria-expanded", String(!collapsed));
  container.hidden = collapsed;
  container.replaceChildren();
  for (const { item, entry, url } of records.slice(0, 3)) {
    const link = element("a", null, "recent-link");
    link.href = url.href;
    if (!container.childElementCount) link.id = "continue-link";
    const date =
      entry.updated > 1
        ? new Date(entry.updated).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })
        : "";
    const percent =
      entry.progress > 0 ? (entry.single ? "" : "本页 ") + Math.round(entry.progress * 100) + "%" : "";
    link.append(element("small", [item.title, date].filter(Boolean).join(" · ")));
    link.append(element("strong", entry.section || entry.title));
    const subtitle = entry.section && entry.title !== item.title ? entry.title : "";
    link.append(element("span", [subtitle, percent, "继续读 →"].filter(Boolean).join(" · ")));
    container.append(link);
  }
}

function setCompact(on) {
  byId("collection-list").classList.toggle("compact", on);
  view.setAttribute("aria-pressed", String(on));
  view.title = on ? "展开书架" : "紧凑书架";
  view.querySelector("use").setAttribute("href", on ? "#expanded" : "#compact");
}

const list = resultList(byId("results-list"), byId("more-results"), (match) =>
  resultLink(
    match,
    match.item.local
      ? new URL(match.item.base, siteRoot)
      : (route) => readerURL(match.item.reader, route, siteRoot),
  ),
);

function applyQuery(tokens, current) {
  const items = library.filter(
    (item) =>
      (filter === "全部" || filter === item.kind || filter === item.category) &&
      (!scope.value || scope.value === item.id),
  );
  const { candidates, words } = selectSources(items, tokens);
  list.clear();
  retry.hidden = true;
  results.hidden = true;
  let count = 0;
  for (const card of cards) {
    const item = candidates.find((it) => it.id === card.dataset.id);
    const haystack =
      item &&
      [
        item.title,
        item.subtitle,
        item.category,
        item.subcategory,
        ...item.topics,
        ...(item.aliases || []),
        card.querySelector(".collection-description").textContent,
      ]
        .join(" ")
        .toLowerCase();
    card.hidden = !item || !words.every((token) => haystack.includes(token));
    if (!card.hidden) count++;
  }
  byId("collection-total").textContent = count;
  byId("collection-list").classList.toggle("matching", !!tokens.length);
  empty.hidden = count > 0 || tokens.length > 0;
  status.textContent = "";
  if (!tokens.length) return;
  status.textContent = "正在查找章节…";
  return searchLibrary({
    candidates,
    words,
    headers: libraryData.dataset.searchIndex,
    current,
    display(matches, done, failures) {
      results.hidden = !matches.length;
      retry.hidden = !done || !failures.length;
      empty.hidden = !done || !!(count || matches.length || failures.length);
      status.textContent = [
        matches.length || done ? `找到 ${count} 项资料、${matches.length} 处匹配` : "",
        !done ? "正在查找正文…" : "",
        done && failures.length ? `${failures.length} 项资料的正文暂未加载` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      status.title = failures.join("、");
      list.update(matches);
    },
  });
}

initShared();
initNotebook();
migrateHistory(library);
setCompact(local.get("view") === "compact");
view.addEventListener("click", () => {
  const on = view.getAttribute("aria-pressed") === "false";
  setCompact(on);
  local.set("view", on ? "compact" : "expanded");
});
byId("dismiss-continue").addEventListener("click", () => {
  local.set("recent-collapsed", byId("recent-items").hidden ? "no" : "yes");
  renderRecent();
});
renderRecent();
window.addEventListener("pageshow", renderRecent);
window.addEventListener("storage", (event) => {
  if (!event.key || event.key.startsWith("reading-room:progress:")) renderRecent();
});
document.addEventListener("librarychange", renderRecent);

const update = bindQuery(search, applyQuery);
retry.addEventListener("click", () => update());
function setFilter(value) {
  filter = value;
  filters.forEach((control) =>
    control.setAttribute("aria-pressed", String(control.dataset.filter === filter)),
  );
  for (const series of document.querySelectorAll(".series")) {
    series.open = series.dataset.category === filter;
  }
  const url = new URL(location.href);
  if (filter === "全部") url.searchParams.delete("category");
  else url.searchParams.set("category", filter);
  if (url.href !== location.href) history.replaceState(history.state, "", url);
}
const category = new URL(location.href).searchParams.get("category");
if (filters.some((control) => control.dataset.filter === category)) {
  setFilter(category);
  scope.value = "";
  update();
}
scope.addEventListener("change", () => {
  setFilter("全部");
  update();
});
filters.forEach((control) =>
  control.addEventListener("click", () => {
    setFilter(control.dataset.filter);
    scope.value = "";
    update();
  }),
);
document.addEventListener("keydown", (event) => {
  if (event.isComposing || document.querySelector("dialog[open]")) return;
  if (
    (event.key === "/" && !isTyping(event.target)) ||
    ((event.ctrlKey || event.metaKey) && event.key === "k")
  ) {
    event.preventDefault();
    search.focus();
  } else if (event.key === "Escape" && event.target === search) {
    search.value = "";
    update();
    search.blur();
  }
});
enhance();
