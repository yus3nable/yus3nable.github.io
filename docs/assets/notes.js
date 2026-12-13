import { button, catalog, element, notice, showDialog, siteRoot } from "./shared.js?v=6b60706dc99a5d0b";
import { entryURL, jumpURL, local, progress, saveProgress, validId, validLocation } from "./storage.js?v=6b60706dc99a5d0b";
import { locateQuote } from "./text.js?v=6b60706dc99a5d0b";

const storageKey = "notes-v1";
const labels = ["", "没懂", "值得复习", "可以实践"];
const kinds = { bookmark: "书签", highlight: "划线", note: "笔记" };
const stringWithin = (text, max) => typeof text === "string" && text.length <= max;

export function validNote(record) {
  return (
    validLocation(record) &&
    validId(record.uid) &&
    typeof record.kind === "string" &&
    Object.hasOwn(kinds, record.kind) &&
    labels.includes(record.label) &&
    stringWithin(record.text, 12000) &&
    (record.unmarked == null || typeof record.unmarked === "boolean") &&
    (!record.quote ||
      (stringWithin(record.quote, 20000) &&
        Number.isSafeInteger(record.from) &&
        record.from >= 0 &&
        stringWithin(record.before, 32) &&
        stringWithin(record.after, 32))) &&
    (record.kind !== "highlight" || !!record.quote) &&
    (record.section == null || stringWithin(record.section, 500))
  );
}

export function mergeBackup(existing, backup, items) {
  const known = new Set(items.map((item) => item.id));
  if (
    backup?.format !== "reading-room-v1" ||
    !Array.isArray(backup.notes) ||
    !Array.isArray(backup.progress) ||
    !backup.notes.every(validNote) ||
    !backup.progress.every(validLocation)
  )
    throw Error("备份格式有误，没有导入。");
  const all = new Map(existing.map((note) => [note.uid, note]));
  let added = 0,
    skipped = 0;
  for (const note of backup.notes) {
    if (!known.has(note.id)) {
      skipped++;
      continue;
    }
    if (!all.has(note.uid)) {
      all.set(note.uid, note);
      added++;
    } else {
      // Keep divergent edits from either device. Re-importing the same file is idempotent.
      let uid = note.uid,
        suffix = 0;
      while (all.has(uid)) {
        const old = all.get(uid);
        if (
          ["id", "route", "kind", "anchor", "text", "quote", "label", "from"].every(
            (k) => old[k] === note[k],
          )
        ) {
          if (note.updated > old.updated && !!note.unmarked !== !!old.unmarked)
            all.set(uid, { ...note, uid });
          break;
        }
        uid = `${note.uid.slice(0, 100)}-${note.updated}-${++suffix}`;
      }
      if (!all.has(uid)) {
        all.set(uid, { ...note, uid });
        added++;
      }
    }
  }
  const positions = backup.progress.filter((entry) => known.has(entry.id));
  return { notes: [...all.values()], positions, added, skipped };
}

// A standalone line and one or more notes can all paint the same passage.
export function annotationGroups(text, entries) {
  const groups = new Map();
  for (const entry of entries) {
    if (!entry.quote || entry.unmarked || entry.kind === "bookmark") continue;
    const span = locateQuote(text, entry);
    if (!span) continue;
    const key = span.from + ":" + span.to;
    if (!groups.has(key)) groups.set(key, { ...span, entries: [] });
    groups.get(key).entries.push(entry);
  }
  return [...groups.values()].sort((a, b) => a.to - a.from - (b.to - b.from));
}

export function withoutHighlight(all, entries, updated = Date.now()) {
  const ids = new Set(entries.map((entry) => entry.uid));
  return all.flatMap((entry) => {
    if (!ids.has(entry.uid)) return [entry];
    if (entry.kind === "highlight" && !entry.text && !entry.label) return [];
    return [{ ...entry, kind: "note", unmarked: true, updated }];
  });
}

function markdownEscape(value) {
  return value.replace(/[\\[\]<>]/g, (char) => "\\" + char);
}

export function exportMarkdown(records, items) {
  const content = ["# 我的阅读笔记"];
  for (const item of items) {
    const entries = records.filter((entry) => entry.id === item.id);
    if (!entries.length) continue;
    content.push("## " + markdownEscape(item.title));
    for (const note of entries) {
      const url = entryURL({ base: item.url }, note, item.url);
      const date = new Date(note.updated).toLocaleDateString("zh-CN");
      const title = markdownEscape(note.section || note.title);
      content.push(
        `### [${title}](<${url.href}>)`,
        [kinds[note.kind], note.label, date].filter(Boolean).join(" · "),
      );
      if (note.quote)
        content.push(
          note.quote
            .split("\n")
            .map((line) => "> " + markdownEscape(line))
            .join("\n"),
        );
      if (note.text) content.push(note.text);
    }
  }
  return content.join("\n\n") + "\n";
}

function download(filename, content, type) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = element("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function notes() {
  const data = local.read(storageKey, []);
  return Array.isArray(data) ? data.filter(validNote) : [];
}

function uid() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("-");
}

export function initNotebook(reader = null) {
  const panel = document.querySelector("#notebook");
  const list = panel.querySelector(".note-list");
  const book = panel.querySelector("#note-book");
  const kind = panel.querySelector("#note-kind");
  const search = panel.querySelector("#note-search");
  const status = panel.querySelector("#note-status");
  const editor = document.querySelector("#note-edit");
  const text = editor.querySelector("textarea");
  const label = editor.querySelector("select");
  const info = reader?.info;
  let items = [],
    draft,
    annotations = [];
  const onPage = (note) => info && note.id === info.id && note.route === info.route;
  let bookmarks = [];
  const currentBookmark = () => {
    const spot = reader.position.snapshot();
    return bookmarks.find((n) => n.anchor === spot.anchor && n.offset === spot.offset);
  };

  function filtered() {
    const term = search.value.trim().toLowerCase();
    return notes()
      .filter(
        (n) =>
          (!book.value || n.id === book.value) &&
          (!kind.value || n.kind === kind.value || n.label === kind.value) &&
          (!term ||
            [n.text, n.quote, n.title, n.section, n.book].join(" ").toLowerCase().includes(term)),
      )
      .sort((a, b) => b.updated - a.updated);
  }
  function paintNotes() {
    if (!reader) return;
    const entries = notes().filter(onPage);
    bookmarks = entries.filter((n) => n.kind === "bookmark");
    const hadMarks = annotations.length > 0;
    annotations = entries.some((entry) => entry.quote) ? annotationGroups(reader.map.text, entries) : [];
    if (annotations.length || hadMarks) reader.map.highlight("annotation", annotations);
    setBookmarkState();
  }
  function setBookmarkState() {
    if (!reader) return;
    const active = bookmarks.length > 0 && !!currentBookmark();
    for (const control of document.querySelectorAll("[data-bookmark]")) {
      control.setAttribute("aria-pressed", String(active));
      control.title = active ? "取消此处书签" : "添加书签";
      control.setAttribute("aria-label", control.title);
    }
  }
  function save(all, message) {
    const ok = local.write(storageKey, all);
    const result = ok ? message : "浏览器未能保存，请在离开本页前导出备份。";
    if (panel.open) {
      renderList();
      status.textContent = result;
    } else notice(result, ok ? 2000 : 6000);
    if (!ok) panel.querySelector(".storage-hint").textContent = result;
    paintNotes();
    return ok;
  }
  function put(entry, message) {
    save([...notes().filter((n) => n.uid !== entry.uid), { ...entry, updated: Date.now() }], message);
  }
  function remove(entry) {
    save(
      notes().filter((n) => n.uid !== entry.uid),
      "已移除" + kinds[entry.kind],
    );
  }
  function unmark(entries) {
    const kept = entries.some((entry) => entry.kind === "note" || entry.text || entry.label);
    save(withoutHighlight(notes(), entries), kept ? "已取消划线，笔记已保留" : "已取消划线");
  }
  function openEditor(entry) {
    draft = entry;
    text.value = entry.text;
    label.value = entry.label;
    editor.querySelector(".note-origin").textContent = entry.section || entry.title;
    const quote = editor.querySelector(".note-quote");
    quote.textContent = entry.quote || "";
    quote.hidden = !entry.quote;
    editor.querySelector(".edit-status").textContent = "";
    showDialog(editor);
  }
  editor.addEventListener("cancel", (event) => {
    if (
      draft &&
      (text.value !== draft.text || label.value !== draft.label) &&
      !window.confirm("放弃尚未保存的笔记？")
    )
      event.preventDefault();
  });
  editor.querySelector("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const value = text.value.trim();
    if (!value && draft.kind !== "bookmark" && (!draft.quote || (draft.unmarked && !label.value))) {
      editor.querySelector(".edit-status").textContent = "写下想法后再保存。";
      return;
    }
    editor.close();
    let kind = draft.kind;
    if (kind !== "bookmark") kind = value || draft.unmarked ? "note" : "highlight";
    put({ ...draft, label: label.value, text: value, kind }, "笔记已保存");
    draft = null;
  });
  function jumpTo(note) {
    if (note.quote) {
      const range = locateQuote(reader.map.text, note);
      if (range) {
        reader.map.reveal(range);
        return;
      }
      notice("原文已变化，已定位到附近小节。");
    }
    reader.position.restore(note);
  }
  function renderList() {
    const entries = filtered();
    list.replaceChildren();
    if (!entries.length)
      list.append(
        element(
          "p",
          notes().length ? "没有匹配的记录" : "读到想记住的地方，点书签或选中文字记笔记。",
          "empty",
        ),
      );
    panel.querySelector("#export-md").disabled = !entries.length;
    for (const entry of entries) {
      const item = items.find((item) => item.id === entry.id);
      const card = element("div", null, "note-card");
      const body = element("div", null, "note-body");
      const name = element(item ? "a" : "strong", entry.section || entry.title);
      if (item) {
        const url = entryURL(item, entry, siteRoot);
        name.href = jumpURL(url, { uid: entry.uid });
        name.addEventListener("click", (event) => {
          if (event.ctrlKey || event.metaKey || event.shiftKey) return;
          panel.close();
          if (onPage(entry)) {
            event.preventDefault();
            reader.position.remember();
            jumpTo(entry);
          }
        });
      }
      body.append(
        element(
          "small",
          [
            entry.book,
            kinds[entry.kind],
            entry.label,
            new Date(entry.updated).toLocaleDateString("zh-CN"),
          ]
            .filter(Boolean)
            .join(" · "),
        ),
        name,
      );
      if (entry.quote) body.append(element("blockquote", entry.quote));
      if (entry.text) body.append(element("p", entry.text));
      card.append(
        body,
        button("编辑", () => openEditor(entry)),
      );
      if (entry.quote && !entry.unmarked && entry.kind !== "bookmark") {
        card.append(
          button("取消划线", () => {
            const samePassage = notes().filter(
              (n) =>
                n.kind !== "bookmark" &&
                n.id === entry.id &&
                n.route === entry.route &&
                n.from === entry.from &&
                n.quote === entry.quote &&
                !n.unmarked,
            );
            unmark(samePassage);
          }),
        );
      }
      if (entry.kind !== "highlight" || entry.label || entry.text)
        card.append(
          button("移除", () => {
            if (window.confirm("移除这条" + kinds[entry.kind] + "？")) remove(entry);
          }),
        );
      list.append(card);
    }
  }
  panel.addEventListener("prepare", async () => {
    status.textContent = "";
    try {
      items = await catalog();
    } catch {
      items = info
        ? [{ id: info.id, title: info.book, base: "read/" + info.id + "/", url: reader.baseURL }]
        : [];
      status.textContent = "资料清单暂时不可用。";
    }
    book.replaceChildren(new Option("全部资料", ""), ...items.map((it) => new Option(it.title, it.id)));
    book.value = info?.id || "";
    kind.value = "";
    search.value = "";
    renderList();
  });
  for (const field of [book, kind, search]) field.addEventListener("input", renderList);
  panel.querySelector("#export-md").onclick = () => {
    download("阅读笔记.md", exportMarkdown(filtered(), items), "text/markdown;charset=utf-8");
  };
  panel.querySelector("#export-json").onclick = () => {
    reader?.position.persist();
    const backup = {
      format: "reading-room-v1",
      notes: notes(),
      progress: items.map((item) => progress(item.id)).filter(Boolean),
    };
    download("阅读室备份.json", JSON.stringify(backup, null, 2), "application/json");
  };
  const file = panel.querySelector("#note-file");
  panel.querySelector("#import-json").onclick = () => file.click();
  file.addEventListener("change", async () => {
    const upload = file.files[0];
    file.value = "";
    if (!upload) return;
    try {
      if (upload.size > 16000000) throw Error("备份过大。");
      const merged = mergeBackup(notes(), JSON.parse(await upload.text()), items);
      let positions = 0,
        failures = 0;
      for (const entry of merged.positions) {
        if ((progress(entry.id)?.updated || 0) >= entry.updated) continue;
        if (saveProgress(entry)) positions++;
        else failures++;
      }
      save(
        merged.notes,
        `已导入 ${merged.added} 条记录、${positions} 项进度。` +
          (merged.skipped ? `另有 ${merged.skipped} 条资料不在当前书架。` : "") +
          (failures ? `浏览器未能保存 ${failures} 项进度，请保留备份。` : ""),
      );
      document.dispatchEvent(new Event("librarychange"));
    } catch (error) {
      status.textContent = error instanceof SyntaxError ? "文件不是有效的 JSON 备份。" : error.message;
    }
  });
  window.addEventListener("storage", (event) => {
    if (event.key === "reading-room:" + storageKey || !event.key) {
      if (panel.open) renderList();
      paintNotes();
    }
  });
  if (!reader) return;
  function create(kind, selection) {
    const spot = reader.position.snapshot();
    const record = { ...spot, kind, uid: uid(), text: "", label: "" };
    if (selection) {
      const { from, quote, before, after } = selection;
      const heading = reader.position.headings.findLast((h) => reader.map.startOf(h.id) <= from);
      Object.assign(record, { from, quote, before, after });
      if (heading) {
        record.anchor = heading.id;
        record.section = heading.section;
      }
    }
    return record;
  }
  document.querySelectorAll("[data-bookmark]").forEach((control) => {
    control.addEventListener("click", () => {
      const existing = currentBookmark();
      if (!existing) put(create("bookmark"), "已添加书签");
      else if (!existing.text || window.confirm("移除此书签及其笔记？")) remove(existing);
    });
  });
  panel.querySelector("#write-note").onclick = () => openEditor(create("note", reader.map.selected()));
  let scrollTimer;
  window.addEventListener(
    "scroll",
    () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(setBookmarkState, 140);
    },
    { passive: true },
  );
  paintNotes();
  return {
    get annotations() {
      return annotations;
    },
    highlight(selection) {
      put(create("highlight", selection), "已划线");
    },
    unmark,
    annotate(selection, existing) {
      openEditor(existing || create("note", selection));
    },
    go(uid) {
      const note = notes().find((n) => n.uid === uid && onPage(n));
      if (!note) return false;
      jumpTo(note);
      return true;
    },
  };
}
