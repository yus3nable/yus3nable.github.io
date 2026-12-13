import { createLoader, element, loadJSON, siteRoot } from "./shared.js?v=6b60706dc99a5d0b";
import { jumpURL } from "./storage.js?v=6b60706dc99a5d0b";
import { wordIndex } from "./text.js?v=6b60706dc99a5d0b";

export function tokensFor(input) {
  return [...new Set(input.trim().toLowerCase().split(/\s+/).filter(Boolean))];
}

function matchesSource(item, term) {
  const names = [item.title, item.subtitle, ...(item.aliases || [])];
  return term.length >= 2 && names.some((name) => name?.toLowerCase().includes(term));
}

export function selectSources(items, tokens) {
  // In “OSTEP 锁”, the book name narrows the scope; it need not occur in every paragraph.
  let candidates = items;
  const words = [...tokens];
  for (const token of tokens) {
    if (words.length < 2) break;
    const matching = candidates.filter((item) => matchesSource(item, token));
    if (matching.length) {
      candidates = matching;
      words.splice(words.indexOf(token), 1);
    }
  }
  return { candidates, words };
}

const prepared = new WeakMap();
function indexRow(row) {
  if (!prepared.has(row)) {
    const title = row.title.toLowerCase();
    const plain = title.replace(/^(?:第\s*\d+\s*[章课节]|\d+(?:\.\d+)*[.、·]?)\s*/, "");
    prepared.set(row, {
      title,
      plain,
      chapter: (row.chapter || "").toLowerCase(),
      text: (row.text || "").toLowerCase(),
    });
  }
  return prepared.get(row);
}

export function rankRows(rows, words, item) {
  const matches = [];
  const phrase = words.join(" ");
  for (const row of rows) {
    const { title, plain, chapter, text } = indexRow(row);
    let score = plain === phrase || title === phrase ? 500 : 0;
    if (score && /^第\s*\d+\s*[章课]/.test(title)) score += 45;
    let anchor = "";
    let contextOnly = true;
    let complete = true;
    let matched = true;
    for (const word of words) {
      const titleMatch = title.includes(word);
      const bodyMatch = text.includes(word);
      if (!titleMatch && !bodyMatch) {
        if (words.length > 1 && chapter.includes(word)) continue;
        matched = false;
        break;
      }
      contextOnly = false;
      if (!anchor || (bodyMatch && !text.includes(anchor))) anchor = word;
      const strongTitle = titleMatch && wordIndex(title, word) >= 0;
      const strongBody = bodyMatch && wordIndex(text, word) >= 0;
      if (!strongTitle && !strongBody) complete = false;
      score += strongTitle ? 90 : strongBody ? 20 : titleMatch ? 6 : 1;
      if (strongTitle && plain.startsWith(word)) score += 25;
    }
    if (!matched || contextOnly) continue;
    matches.push({ row, item, score: score + (complete ? 200 : 0), anchor, words, complete });
  }
  return matches;
}

export function sortMatches(matches) {
  const exact = matches.filter((match) => match.complete);
  return (exact.length ? exact : matches).sort(
    (a, b) => b.score - a.score || a.row.title.length - b.row.title.length,
  );
}

export function excerpt(row, anchor) {
  if (!row.text) return "";
  const lower = indexRow(row).text;
  const exact = wordIndex(lower, anchor);
  const index = exact >= 0 ? exact : Math.max(0, lower.indexOf(anchor));
  const start = Math.max(0, index - 32);
  return (
    (start ? "…" : "") + row.text.slice(start, start + 110) + (row.text.length > start + 110 ? "…" : "")
  );
}

export function paint(node, text, words) {
  const lower = text.toLowerCase();
  let start = 0;
  while (start < text.length) {
    let i = text.length;
    let length = 0;
    for (const word of words) {
      const at = lower.indexOf(word, start);
      if (at >= 0 && at < i && word) {
        i = at;
        length = word.length;
      }
    }
    node.append(document.createTextNode(text.slice(start, i)));
    if (!length) break;
    node.append(element("mark", text.slice(i, i + length)));
    start = i + length;
  }
}

export function resultLink(match, base, onSelect) {
  const { row, item, words, anchor } = match;
  const link = element("a", null, "document-result");
  const url = typeof base === "function" ? base(row.route) : new URL(row.route, base);
  link.href = jumpURL(url, { words, anchor, offset: row.offset });
  const path = [item?.title, row.chapter].filter((value) => value && value !== row.title);
  if (path.length) link.append(element("small", [...new Set(path)].join(" · ")));
  const title = element("strong");
  paint(title, row.title, words);
  link.append(title);
  if (row.text) {
    const summary = element("span");
    paint(summary, excerpt(row, anchor), words);
    link.append(summary);
  }
  if (onSelect)
    link.addEventListener("click", (event) => {
      if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
        onSelect(event, url, match);
    });
  return link;
}

export function resultList(container, more, makeLink) {
  let matches = [];
  let limit = 12;
  function draw() {
    const focused = container.contains(document.activeElement) && document.activeElement.href;
    container.replaceChildren(...matches.slice(0, limit).map(makeLink));
    more.hidden = matches.length <= limit;
    if (focused)
      Array.from(container.children)
        .find((a) => a.href === focused)
        ?.focus({ preventScroll: true });
  }
  more.addEventListener("click", () => {
    const first = limit;
    limit += 12;
    draw();
    container.children[first]?.focus();
  });
  return {
    update(rows) {
      matches = rows;
      draw();
    },
    clear() {
      matches = [];
      limit = 12;
      draw();
    },
  };
}

// Invalidate old responses at input time, including IME pre-edit and the debounce window.
export function bindQuery(input, handler) {
  let generation = 0;
  let composing = false;
  let timer;
  function run(delay = 0, onReady) {
    const version = ++generation;
    clearTimeout(timer);
    if (composing) return;
    const invoke = async () => {
      await handler(tokensFor(input.value), () => generation === version);
      if (generation === version) onReady?.();
    };
    if (delay && input.value.trim()) timer = setTimeout(invoke, delay);
    else invoke();
  }
  input.addEventListener("compositionstart", () => {
    composing = true;
    run();
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    run(50);
  });
  input.addEventListener("input", () => run(110));
  return run;
}

const loadMap = createLoader(
  undefined,
  async (response) => new Uint8Array(await response.arrayBuffer()),
);

export function trigramHash(a, b, c) {
  return ((a * 73856093) ^ (b * 19349663) ^ (c * 83492791)) >>> 0;
}

async function candidateParts(filter, words, items) {
  const planned = new Map();
  if (!filter || items.length < 2 || items.every((item) => loadJSON.has(new URL(item.search, siteRoot))))
    return planned;
  const longest = words.reduce((a, b) => (b.length > a.length ? b : a), "");
  const token = Array.from(longest, (char) => char.codePointAt(0));
  if (token.length < 3) return planned;
  const { buckets, stride, parts, version } = filter;
  const last = token.length - 3;
  const positions = new Set([0, Math.floor(last / 2), last]);
  const checks = await Promise.all(
    Array.from(positions, async (i) => {
      const hash = trigramHash(token[i], token[i + 1], token[i + 2]) % (buckets * stride * 8);
      const file = `assets/search/map/${hash % buckets}.bin?v=${version}`;
      const data = await loadMap(new URL(file, siteRoot));
      if (data.length !== parts.length * stride) throw Error("检索分片不完整");
      const bit = Math.floor(hash / buckets);
      return (block) => data[block * stride + (bit >> 3)] & (1 << (bit % 8));
    }),
  );
  parts.forEach(([id, path], index) => {
    if (!planned.has(id)) planned.set(id, { total: 0, files: [] });
    const group = planned.get(id);
    group.total++;
    if (checks.every((test) => test(index))) group.files.push(path);
  });
  return planned;
}

async function searchRows(item, group) {
  const full = new URL(item.search, siteRoot);
  // Already loaded data and broad terms are cheaper to read from the complete index.
  if (group && !loadJSON.has(full) && group.files.length < group.total * 0.6) {
    try {
      const pages = await Promise.all(group.files.map((file) => loadJSON(new URL(file, siteRoot))));
      return pages.flat();
    } catch (error) {
      console.warn("分片加载失败，改用完整索引", error);
    }
  }
  return loadJSON(full);
}

export async function searchLibrary({ candidates, words, headers, current, display }) {
  const byId = new Map(candidates.map((item) => [item.id, item]));
  const groups = new Map();
  const failures = [];
  let plan;
  // Heading matches arrive first. Replace each group with richer full-text matches as it loads.
  try {
    const { headings, filter, versions } = await loadJSON(headers);
    if (!current()) return;
    for (const [id, route, title, chapter] of headings) {
      if (!byId.has(id)) continue;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push({ route, title, chapter });
    }
    for (const [id, rows] of groups) groups.set(id, rankRows(rows, words, byId.get(id)));
    display(sortMatches([...groups.values()].flat()), false, failures);
    if (candidates.every((item) => versions?.includes(item.search)))
      plan = await candidateParts(filter, words, candidates);
  } catch (error) {
    console.warn("快速检索不可用，继续检索正文", error);
  }
  if (!current()) return;
  const priority = (item) => groups.get(item.id)?.reduce((best, m) => Math.max(best, m.score), 0) || 0;
  const queue = [...candidates].sort((a, b) => priority(b) - priority(a));
  let frame;
  async function worker() {
    while (queue.length && current()) {
      const item = queue.shift();
      try {
        const rows = await searchRows(item, plan?.get(item.id));
        if (!current()) return;
        groups.set(item.id, rankRows(rows, words, item));
      } catch (error) {
        if (!current()) return;
        failures.push(item.title);
        console.warn(item.title + "正文暂时无法加载", error);
      }
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = null;
          if (current()) display(sortMatches([...groups.values()].flat()), false, failures);
        });
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  if (frame) cancelAnimationFrame(frame);
  if (current()) display(sortMatches([...groups.values()].flat()), true, failures);
}
