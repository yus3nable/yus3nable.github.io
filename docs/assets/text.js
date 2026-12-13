// Text positions ignore reader controls. Formatting tags do not interrupt a match.
const blockSelector = "h1,h2,h3,h4,h5,h6,p,li,td,th,pre,blockquote,figcaption";
export function wordIndex(text, token, start = 0) {
  if (!/^[a-z0-9_+.#-]+$/i.test(token)) return text.indexOf(token, start);
  for (let i = text.indexOf(token, start); i !== -1; i = text.indexOf(token, i + 1)) {
    if (!/[\da-z_]/i.test(text[i - 1] || "") && !/[\da-z_]/i.test(text[i + token.length] || ""))
      return i;
  }
  return -1;
}

export function findOccurrences(text, words) {
  const lower = text.toLowerCase();
  const results = [];
  for (const word of words) {
    if (!word) continue;
    for (let from = lower.indexOf(word); from !== -1; from = lower.indexOf(word, from + word.length)) {
      results.push({ from, to: from + word.length });
    }
  }
  return results.sort((a, b) => a.from - b.from || b.to - a.to);
}

export function locateQuote(text, saved) {
  const { from, quote, before, after } = saved;
  if (typeof quote !== "string" || !quote) return null;
  let best = -1,
    bestScore = -1;
  for (let i = text.indexOf(quote); i !== -1; i = text.indexOf(quote, i + 1)) {
    let score = i === from ? 1 : 0;
    if (before && text.slice(Math.max(0, i - before.length), i) === before) score += 2;
    if (after && text.slice(i + quote.length, i + quote.length + after.length) === after) score += 2;
    if (score > bestScore || (score === bestScore && Math.abs(i - from) < Math.abs(best - from))) {
      best = i;
      bestScore = score;
    }
  }
  if (best !== -1) return { from: best, to: best + quote.length };
  // An editor may have split a paragraph between sentences. Only restore
  // an unambiguous match, without relaxing wording or punctuation.
  const breaks = /([。！？])\n/g;
  const needle = quote.replace(breaks, "$1");
  if (!/[。！？]./.test(needle)) return null;
  const joined = text.replace(breaks, "$1");
  const start = joined.indexOf(needle);
  if (start < 0 || joined.indexOf(needle, start + 1) !== -1) return null;
  const span = { from: start, to: start + needle.length };
  for (const match of text.matchAll(breaks)) {
    const newline = match.index + 1;
    if (newline >= span.to) break;
    if (newline <= span.from) span.from++;
    span.to++;
  }
  return span;
}

export function textMap(article) {
  let nodes, offsets, text, landmarks;
  const paint = new Map();
  const native = !!(globalThis.CSS?.highlights && globalThis.Highlight);
  function scan() {
    nodes = [];
    offsets = new Map();
    landmarks = new Map();
    text = "";
    const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
    let block;
    for (let node; (node = walker.nextNode());) {
      const parent = node.parentElement;
      if (
        parent.closest(
          "script,style,button,[hidden],[aria-hidden=true],[data-ignore],.headerlink,.md-content__button",
        )
      )
        continue;
      const current = parent.closest(blockSelector);
      if (!current && !node.data.trim()) continue;
      if (current !== block && text) text += "\n";
      block = current;
      if (block?.id && !landmarks.has(block.id)) landmarks.set(block.id, text.length);
      const point = { node, start: text.length, block };
      offsets.set(node, point);
      nodes.push(point);
      text += node.data;
      point.end = text.length;
    }
  }
  function pointAt(offset, end) {
    let low = 0,
      high = nodes.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (nodes[mid].end < offset || (!end && nodes[mid].end === offset)) low = mid + 1;
      else high = mid;
    }
    return nodes[Math.min(low, nodes.length - 1)];
  }
  function rangeOf({ from, to }) {
    const a = pointAt(from, false),
      b = pointAt(to, true);
    const range = document.createRange();
    range.setStart(a.node, Math.max(0, from - a.start));
    range.setEnd(b.node, Math.min(b.node.length, to - b.start));
    return range;
  }
  function selected() {
    const sel = window.getSelection();
    if (!sel?.rangeCount || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    if (!article.contains(range.commonAncestorContainer)) return null;
    const a = offsets.get(range.startContainer),
      b = offsets.get(range.endContainer);
    let from = a && a.start + range.startOffset;
    let to = b && b.start + range.endOffset;
    // Select-all, triple clicks and mobile handles can end at element boundaries.
    if (!a || !b) {
      const inside = nodes.filter((n) => range.intersectsNode(n.node));
      if (!inside.length) return null;
      from ??= inside[0].start;
      to ??= inside.at(-1).end;
    }
    while (from < to && /\s/.test(text[from])) from++;
    while (to > from && /\s/.test(text[to - 1])) to--;
    if (from >= to) return null;
    return excerpt({ from, to }, range.getBoundingClientRect());
  }
  function excerpt({ from, to }, rect) {
    return {
      from,
      quote: text.slice(from, to),
      before: text.slice(Math.max(0, from - 32), from),
      after: text.slice(to, to + 32),
      rect,
    };
  }
  function renderFallback() {
    for (const mark of article.querySelectorAll("mark[data-reader-mark]")) {
      const parent = mark.parentNode;
      mark.replaceWith(...mark.childNodes);
      parent.normalize();
    }
    scan();
    for (const [key, spans] of paint) {
      // Process non-overlapping runs in reverse so earlier offsets remain valid.
      let boundary = Infinity;
      for (const original of [...spans].sort((a, b) => b.from - a.from)) {
        const span = { from: original.from, to: Math.min(original.to, boundary) };
        if (span.to <= span.from) continue;
        boundary = span.from;
        const first = pointAt(span.from, false);
        for (let i = nodes.indexOf(first); i < nodes.length && nodes[i].start < span.to; i++) {
          const { node, start, end } = nodes[i];
          const range = document.createRange();
          range.setStart(node, Math.max(0, span.from - start));
          range.setEnd(node, Math.min(end, span.to) - start);
          const mark = elementMark(key);
          range.surroundContents(mark);
        }
      }
      scan();
    }
  }
  function elementMark(key) {
    const mark = document.createElement("mark");
    mark.dataset.readerMark = key;
    return mark;
  }
  function highlight(key, spans) {
    ensure();
    if (!native) {
      if (spans.length) paint.set(key, spans);
      else if (!paint.delete(key)) return;
      renderFallback();
      return;
    }
    if (!spans.length) CSS.highlights.delete(key);
    else {
      const layer = new Highlight();
      for (const span of spans) layer.add(rangeOf(span));
      layer.priority = key === "active-match" ? 3 : key === "search-match" ? 2 : 1;
      CSS.highlights.set(key, layer);
    }
  }
  function reveal(span) {
    const rect = rangeOf(span).getBoundingClientRect();
    window.scrollBy(0, rect.top - Math.min(innerHeight * 0.32, 260));
  }
  function ensure() {
    if (!nodes) scan();
  }
  function startOf(id) {
    ensure();
    if (landmarks.has(id)) return landmarks.get(id);
    const node = document.getElementById(id);
    return node ? (nodes.find((item) => node.contains(item.node))?.start ?? 0) : 0;
  }
  return {
    get text() {
      ensure();
      return text;
    },
    selected() {
      ensure();
      return selected();
    },
    bounds(span) {
      ensure();
      return rangeOf(span).getBoundingClientRect();
    },
    // Match the tapped line, not the empty space in a multiline bounding box.
    hitTest(span, x, y) {
      ensure();
      for (const rect of rangeOf(span).getClientRects()) {
        if (rect.left <= x && x < rect.right && rect.top <= y && y < rect.bottom)
          return excerpt(span, rect);
      }
      return null;
    },
    getBlock(offset) {
      ensure();
      return pointAt(offset, false)?.block;
    },
    startOf,
    highlight,
    reveal,
  };
}
