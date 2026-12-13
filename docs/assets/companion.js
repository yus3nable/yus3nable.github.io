import { button, element, loadJSON, siteRoot } from "./shared.js?v=6b60706dc99a5d0b";
import { fragmentId, readerURL } from "./storage.js?v=6b60706dc99a5d0b";
import { sourceArticle } from "./source.js?v=6b60706dc99a5d0b";

const toReader = (route) => readerURL("./", route, location.href);
const linkFor = (route, title) => {
  const link = element("a", title);
  link.href = toReader(route);
  link.dataset.page = route;
  return link;
};

function renderOutline(groups, active, current, article) {
  const outline = document.querySelector(".course-outline > ol");
  function sections(group) {
    const list = element("ul", null, "chapter-sections");
    for (const [route, title] of group.pages) {
      const row = element("li");
      const link = linkFor(route, title);
      if (route === current) link.setAttribute("aria-current", "page");
      row.append(link);
      if (route === current) {
        const inner = element("ul");
        for (const heading of article.querySelectorAll(":scope > :is(h2,h3,h4,h5,h6)")) {
          const part = element("li");
          const anchor = element("a", heading.textContent.trim());
          anchor.dataset.sectionId = heading.id;
          anchor.href = "#" + encodeURIComponent(heading.id);
          part.append(anchor);
          inner.append(part);
        }
        if (inner.childElementCount) row.append(inner);
      }
      list.append(row);
    }
    return list;
  }
  for (const group of groups) {
    const li = element("li");
    const chapter = element("div", null, "chapter-row");
    const link = linkFor(...group.pages[0]);
    link.textContent = group.title;
    chapter.append(link);
    li.append(chapter);
    const selected = group === active;
    const expandable = group.pages.length > 1 || (selected && article.querySelector("h2,h3,h4"));
    if (expandable) {
      const container = element("div");
      container.id = "rr-sections-" + group.id;
      container.hidden = !selected;
      const toggle = button(
        "",
        () => {
          if (!container.childElementCount) container.append(sections(group));
          container.hidden = !container.hidden;
          toggle.setAttribute("aria-expanded", String(!container.hidden));
        },
        "chapter-toggle",
      );
      const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      const use = document.createElementNS(icon.namespaceURI, "use");
      use.setAttribute("href", "#down");
      icon.append(use);
      icon.setAttribute("aria-hidden", "true");
      toggle.append(icon);
      toggle.setAttribute("aria-label", group.title + "的小节");
      toggle.setAttribute("aria-controls", container.id);
      toggle.setAttribute("aria-expanded", String(selected));
      if (selected) container.append(sections(group));
      chapter.append(toggle);
      li.append(container);
    } else if (selected) link.setAttribute("aria-current", "page");
    outline.append(li);
  }
}

function neighbors(pages, current) {
  const navigation = document.querySelector(".page-nav");
  for (const offset of [-1, 1]) {
    const other = pages[current + offset];
    if (!other) {
      navigation.append(element("span"));
      continue;
    }
    const link = linkFor(...other);
    link.rel = offset === 1 ? "next" : "prev";
    link.prepend(element("small", offset === 1 ? "下一节 →" : "← 上一节"));
    navigation.append(link);
  }
}

export async function loadCompanion(article, info) {
  const status = document.getElementById("source-status");
  const original = document.getElementById("original-page");
  const requested = new URL(location.href).searchParams.get("page");
  status.textContent = "正在加载正文…";
  try {
    const groups = await loadJSON(new URL("outline.json?v=" + info.outlineVersion, location.href));
    const pages = groups.flatMap((group) => group.pages);
    const routes = new Map(pages.map(([route], index) => [decodeURIComponent(route), index]));
    const current = requested ? routes.get(requested) : 0;
    if (current === undefined) throw Error("找不到这一页，请从目录重新选择。");
    const [route, title] = pages[current];
    const active = groups.find((group) => group.pages.includes(pages[current]));
    const source = new URL(route, info.source);
    if (!source.href.startsWith(info.source)) throw Error("原站地址无效。");
    original.href = source;
    const response = await fetch(source, { credentials: "omit", redirect: "error" });
    if (!response.ok) throw Error("原站正文暂不可用。");
    function resolveLink(target) {
      if (!target.href.startsWith(info.source)) return target.href;
      if (target.pathname === source.pathname && target.hash) return target.hash;
      const path = target.href.split(/[?#]/)[0].slice(info.source.length) || "index.html";
      let index = routes.get(decodeURIComponent(path));
      if (index == null && /\/(?:index|chapter)\.html$/.test(path)) {
        const prefix = path.slice(0, path.lastIndexOf("/") + 1);
        index = pages.findIndex(([route]) => route.startsWith(prefix));
      }
      if (index == null || index < 0) return target.href;
      return readerURL(info.reader, pages[index][0], siteRoot, target.hash.slice(1)).href;
    }
    const content = sourceArticle(await response.text(), source, info.source, resolveLink);
    Object.assign(info, { route, page: route, title });
    article.dataset.pageId = route;
    document.title = title + " · " + info.book;
    document.querySelector('link[rel="canonical"]').href = source.href;
    document.querySelector(".section-copy-data").remove();
    article.replaceChildren(content);
    article.querySelectorAll("h2,h3,h4,h5,h6").forEach((heading, index) => {
      heading.id ||= "section-" + (index + 1);
    });
    const context = element("div", null, "source-context");
    context.append(element("span", active.title === title ? info.book : active.title), original);
    document.getElementById("main").prepend(context);
    renderOutline(groups, active, route, article);
    neighbors(pages, current);
    if (location.hash) {
      const target = document.getElementById(fragmentId(location));
      target?.scrollIntoView();
    }
    return true;
  } catch (error) {
    console.warn("读取原站失败", error);
    status.textContent = "暂时无法加载正文，请重试或打开原站。";
    status.append(
      " ",
      button("重试", () => location.reload(), "action"),
    );
    return false;
  }
}
