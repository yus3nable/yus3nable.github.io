/* Keep existing external URLs usable. The full reader has its own styles and never changes the host theme. */
import { catalog, element, loadJSON, siteRoot } from "./shared.js?v=ade99d7ea2cb4d28";
import { initCopy } from "./copy.js?v=ade99d7ea2cb4d28";
import { createPosition } from "./position.js?v=ade99d7ea2cb4d28";
import { readerURL, validRoute } from "./storage.js?v=ade99d7ea2cb4d28";

export async function attachReader() {
  const article = document.querySelector(".md-content__inner, .prose");
  if (!article || article.dataset.materialId) return;
  const notice = element("div", "", "reader-copy-message");
  notice.setAttribute("role", "status");
  document.body.append(notice);
  let timer;
  initCopy(article, location.href, (message) => {
    clearTimeout(timer);
    notice.textContent = message;
    timer = setTimeout(() => {
      notice.textContent = "";
    }, 2400);
  });
  const items = await catalog();
  const item = items.find((row) => !row.local && location.href.startsWith(row.url));
  if (!item) return;
  const route = location.href.slice(item.url.length).split(/[?#]/)[0] || "index.html";
  if (!validRoute(route) || route.endsWith("/chapter.html")) return;
  const groups = await loadJSON(new URL(item.reader + "outline.json", siteRoot));
  const page = groups
    .flatMap((group) => group.pages)
    .find(([path]) => decodeURIComponent(path) === decodeURIComponent(route));
  if (!page) return;
  const [indexedRoute] = page;
  const book = article.querySelector(".book-prose") || article;
  const jump = element("a", "用阅读室打开 ↗", "reader-mode-entry");
  jump.href = readerURL(item.reader, indexedRoute, siteRoot, location.hash.slice(1));
  article.before(jump);
  if (indexedRoute === "index.html" || siteRoot.origin !== location.origin) return;
  const title = article.querySelector("h1")?.textContent.trim().replace(/¶$/, "") || document.title;
  const position = createPosition(book, {
    id: item.id,
    book: item.title,
    title,
    page: indexedRoute,
    route: indexedRoute,
  });
  position.start();
}
