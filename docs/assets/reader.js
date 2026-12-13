import { initShared, enhance } from "./shared.js?v=6b60706dc99a5d0b";
import { fragmentId, takeJump } from "./storage.js?v=6b60706dc99a5d0b";
import { createPosition } from "./position.js?v=6b60706dc99a5d0b";
import { textMap } from "./text.js?v=6b60706dc99a5d0b";
import { initNavigation } from "./navigation.js?v=6b60706dc99a5d0b";
import { initCopy } from "./copy.js?v=6b60706dc99a5d0b";
import { initViewer } from "./viewer.js?v=6b60706dc99a5d0b";
import { initNotebook } from "./notes.js?v=6b60706dc99a5d0b";
import { initExcerptTools } from "./excerpt.js?v=6b60706dc99a5d0b";

const article = document.querySelector(".prose");
const info = JSON.parse(document.getElementById("page-data").textContent);
if (info.external) {
  const { loadCompanion } = await import("./companion.js?v=6b60706dc99a5d0b");
  if (await loadCompanion(article, info)) initialize();
} else initialize();

function initialize() {
  const canonical = document.querySelector('link[rel="canonical"]').href;
  const baseURL = info.source || new URL(info.route === "./" ? "./" : "../", canonical).href;

  initShared();
  initCopy(article, canonical);
  initViewer(article);
  const navigation = initNavigation(info);
  const position = createPosition(article, info, navigation.markCurrent);
  const reader = { info, article, baseURL, position, map: textMap(article) };
  const search = navigation.attach(reader);
  const notebook = initNotebook(reader);
  initExcerptTools(reader, notebook);
  article.addEventListener("click", (event) => {
    const link = event.target.closest('a[href^="#"]:not([data-nav])');
    if (link && !event.defaultPrevented && !link.classList.contains("footnote-backref"))
      position.remember();
  });
  enhance();
  position.start();
  if (location.hash) {
    // WebKit can realign a fragment after the first scroll. Keep the temporary
    // fragment until native navigation ends, then expose the normal section URL.
    const initialURL = location.href;
    const locate = () =>
      requestAnimationFrame(() => {
        if (location.href !== initialURL) return;
        const jump = takeJump();
        if (!jump) return;
        const id = fragmentId(location);
        if (jump.words) search.showMatches(jump.words, id, jump.offset);
        else if (!notebook.go(jump.uid)) document.getElementById(id)?.scrollIntoView();
      });
    if (document.readyState === "complete") locate();
    else window.addEventListener("load", locate, { once: true });
  }
}
