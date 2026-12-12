// A denied or full storage area must not stop navigation, search or copying.
export function storage(area) {
  const transient = new Map();
  const prefix = "reading-room:";
  function get(key) {
    if (transient.has(key)) return transient.get(key);
    try {
      return globalThis[area].getItem(prefix + key);
    } catch {
      return null;
    }
  }
  function set(key, value) {
    try {
      if (value == null) globalThis[area].removeItem(prefix + key);
      else globalThis[area].setItem(prefix + key, String(value));
      transient.delete(key);
      return true;
    } catch {
      transient.set(key, value == null ? null : String(value));
      return false;
    }
  }
  function read(key, fallback = null) {
    try {
      return JSON.parse(get(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }
  function write(key, value) {
    return set(key, JSON.stringify(value));
  }
  return { get, set, read, write };
}

export const local = storage("localStorage");
export const session = storage("sessionStorage");

export function validRoute(route) {
  if (typeof route !== "string" || !route || route.length > 2048) return false;
  try {
    const path = decodeURIComponent(route);
    if (path.trim() !== path || path.includes(":")) return false;
    return (
      !/^[a-z]+:|^\/|[\\?#\x00-\x1f]/i.test(path) &&
      !path.split("/").includes("..") &&
      (path === "./" || path.endsWith(".html"))
    );
  } catch {
    return false;
  }
}

export function validId(value) {
  return typeof value === "string" && /^[\w-]{1,140}$/.test(value);
}

export function validLocation(entry) {
  return (
    !!entry &&
    validId(entry.id) &&
    validRoute(entry.route) &&
    typeof entry.title === "string" &&
    entry.title.length <= 500 &&
    typeof entry.book === "string" &&
    entry.book.length <= 500 &&
    Number.isSafeInteger(entry.updated) &&
    entry.updated > 0 &&
    entry.updated <= 8640000000000000 &&
    ["anchor", "section", "preview", "blockId", "page"].every(
      (key) => entry[key] == null || (typeof entry[key] === "string" && entry[key].length <= 2048),
    ) &&
    (entry.progress == null ||
      (Number.isFinite(entry.progress) && entry.progress >= 0 && entry.progress <= 1)) &&
    (entry.offset == null || (Number.isSafeInteger(entry.offset) && entry.offset >= 0)) &&
    (entry.within == null || Number.isFinite(entry.within))
  );
}

export function progress(id) {
  const entry = local.read("progress:" + id);
  return validLocation(entry) && entry.id === id ? entry : null;
}

export function saveProgress(entry) {
  return validLocation(entry) && local.write("progress:" + entry.id, entry);
}

export function entryURL(item, entry, root = document.baseURI) {
  const base = new URL(item.base, root);
  const url = new URL(entry.route, base);
  if (!validRoute(entry.route) || !url.href.startsWith(base.href)) throw Error("阅读地址无效");
  if (item.reader && item.local === false)
    return readerURL(item.reader, entry.route, root, entry.anchor);
  if (entry.anchor) url.hash = entry.anchor;
  return url;
}

export function readerURL(reader, route, root, anchor) {
  const [path, fragment] = route.split("#");
  if (!validRoute(path)) throw Error("阅读地址无效");
  const url = new URL(reader, root);
  if (path !== "./") url.searchParams.set("page", decodeURIComponent(path));
  if (anchor || fragment) url.hash = anchor || fragment;
  return url;
}

export function samePage(url) {
  return (
    url.origin === location.origin &&
    url.pathname === location.pathname &&
    url.search === location.search
  );
}

export function migrateHistory(catalog) {
  const record = local.read("last-opened");
  if (!record || typeof record.url !== "string") return;
  const item = catalog.find((row) => record.url.startsWith(row.url));
  if (!item || progress(item.id)) return;
  const [path, fragment] = record.url.slice(item.url.length).split("#");
  if (!validRoute(path || "./")) return;
  saveProgress({
    id: item.id,
    book: item.title,
    title: typeof record.title === "string" ? record.title : item.title,
    route: path || "./",
    anchor: fragment || "",
    updated: 1,
  });
}

// Keep the destination self-contained for middle-click and new tabs. The fragment
// never reaches the HTTP server and a note link only carries its random ID.
const marker = "~rr~";

export function jumpURL(target, { uid, words, anchor, offset }) {
  const url = new URL(target);
  const params = new URLSearchParams();
  if (uid) params.set("note", uid);
  else {
    const ordered = anchor ? [anchor, ...words.filter((word) => word !== anchor)] : words;
    params.set("q", ordered.join(" "));
    if (Number.isSafeInteger(offset)) params.set("at", offset);
  }
  url.hash = url.hash.slice(1) + marker + params.toString();
  return url;
}

export function fragmentId(url) {
  try {
    return decodeURIComponent(url.hash.slice(1));
  } catch {
    return "";
  }
}

export function takeJump(url = new URL(location.href), state = history) {
  const split = url.hash.indexOf(marker);
  if (split === -1) return null;
  const data = url.hash.slice(split + marker.length);
  url.hash = url.hash.slice(1, split);
  state.replaceState(state.state, "", url);
  if (data.length > 8192) return null;
  const params = new URLSearchParams(data);
  const uid = params.get("note");
  if (uid) return validId(uid) ? { uid } : null;
  const query = params.get("q")?.trim();
  if (!query || query.length > 512) return null;
  const words = Array.from(new Set(query.toLowerCase().split(/\s+/)));
  const offset = Number(params.get("at") ?? -1);
  return { words, offset: Number.isSafeInteger(offset) && offset >= 0 ? offset : null };
}
