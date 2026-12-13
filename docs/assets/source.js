/* Read only the article. Source scripts, navigation, forms and inline styling stay on the original site. */
import { element } from "./shared.js?v=64f78769065f93a1";

const allowed = new Set(
  (
    "a abbr b blockquote br caption cite code dd del details div dl dt em figcaption figure " +
    "h1 h2 h3 h4 h5 h6 hr i img kbd li mark ol p pre q s samp section small span strong sub summary sup " +
    "table tbody td tfoot th thead time tr u ul"
  ).split(" "),
);

function parsePage(markup) {
  // HTML in a template stays inert, including image requests, until explicitly copied.
  const template = document.createElement("template");
  template.innerHTML = markup;
  const page = template.content;
  const body =
    page.querySelector("article .book-prose, article .part-overview, main .prose") ||
    page.querySelector("article.md-content__inner");
  if (!body) throw Error("原站版式已变化，请打开原站阅读。");
  page
    .querySelectorAll(
      ".headerlink,.md-clipboard,.md-content__button,.reader-actions,[hidden],[aria-hidden=true]",
    )
    .forEach((n) => n.remove());
  const video = page.querySelector('a[href^="https://www.bilibili.com/video/"]')?.getAttribute("href");
  return { body, title: page.querySelector("article h1"), video };
}

function imageURL(node, url, base) {
  const path = node.getAttribute("src");
  if (!path) return null;
  const image = new URL(path, url);
  if (!image.href.startsWith(base) || !/\.(png|jpe?g|gif|webp|svg)$/i.test(image.pathname)) return null;
  return image.href;
}

function videoLink(node, video) {
  const match = node.textContent.match(/(\d{2}):([0-5]\d):([0-5]\d)/);
  if (!match) return;
  const url = new URL(video);
  url.searchParams.set("t", +match[1] * 3600 + +match[2] * 60 + +match[3]);
  const link = element("a", "回看 " + match[0], "video-time");
  link.href = url.href;
  link.dataset.ignore = "";
  link.rel = "noopener noreferrer";
  link.target = "_blank";
  node.append(" ", link);
}

export function sourceArticle(markup, url, base, resolveLink) {
  const { body, title, video } = parsePage(markup);
  const result = document.createDocumentFragment();
  const ids = new Set();
  function copy(source, parent) {
    if (source.nodeType === Node.TEXT_NODE) {
      parent.append(source.data);
      return;
    }
    const tag = source.localName;
    if (!allowed.has(tag) || source.namespaceURI !== "http://www.w3.org/1999/xhtml") return;
    if ((tag === "div" && source.classList.contains("highlight")) || (tag === "span" && !source.id)) {
      for (const child of source.childNodes) copy(child, parent);
      return;
    }
    const node = element(tag);
    if (tag === "a") {
      const href = source.getAttribute("href");
      if (href) {
        const target = new URL(href, url);
        if (["https:", "http:", "mailto:"].includes(target.protocol)) {
          node.href = resolveLink(target);
          if (target.origin !== url.origin) node.rel = "noreferrer";
        }
      }
    } else if (tag === "img") {
      const src = imageURL(source, url, base);
      if (!src) {
        parent.append(source.getAttribute("alt") || "");
        return;
      }
      node.alt = source.getAttribute("alt") || "正文插图";
      node.crossOrigin = "anonymous";
      node.loading = "lazy";
      node.decoding = "async";
      node.src = src;
      let link = parent;
      if (parent.localName !== "a") {
        link = element("a");
        parent.append(link);
      }
      if (!link.hasAttribute("href") || link.href === src) {
        link.href = src;
        link.className = "image-link";
      }
      parent = link;
    }
    const id = source.id;
    if (id && !ids.has(id) && !document.getElementById(id)) {
      node.id = id;
      ids.add(id);
    }
    for (const name of ["start", "colspan", "rowspan", "width", "height"]) {
      if (/^\d{1,5}$/.test(source.getAttribute(name)))
        node.setAttribute(name, source.getAttribute(name));
    }
    for (const child of source.childNodes) copy(child, node);
    if (video && source.matches("p.timing, figcaption")) videoLink(node, video);
    parent.append(node);
  }
  if (title && !body.contains(title)) copy(title, result);
  for (const child of body.childNodes) copy(child, result);
  if (!result.querySelector("h1") || !result.textContent.trim())
    throw Error("未读到原站正文，请打开原站阅读。");
  return result;
}
