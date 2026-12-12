import { local } from "./storage.js?v=d758743e1467481e";

export const siteRoot = new URL("../", import.meta.url);
export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function button(label, handler, className) {
  const node = element("button", label, className);
  node.type = "button";
  node.addEventListener("click", handler);
  return node;
}

export function showDialog(dialog) {
  if (!dialog.open) dialog.showModal();
}

let noticeTimer;
export function notice(message, duration = 2300) {
  const toast = document.getElementById("notice");
  if (!toast) return;
  clearTimeout(noticeTimer);
  toast.textContent = message;
  noticeTimer = setTimeout(() => {
    toast.textContent = "";
  }, duration);
}

export function createLoader(fetchData = (url) => fetch(url), decode = (response) => response.json()) {
  const requests = new Map();
  function load(url) {
    const key = String(url);
    if (!requests.has(key)) {
      const request = Promise.resolve()
        .then(() => fetchData(key))
        .then((response) => {
          if (!response.ok) throw Error("加载失败 (" + response.status + ")");
          return decode(response);
        })
        .catch((error) => {
          requests.delete(key);
          throw error;
        });
      requests.set(key, request);
    }
    return requests.get(key);
  }
  load.has = (url) => requests.has(String(url));
  return load;
}
export const loadJSON = createLoader();

export function catalog() {
  const data = document.getElementById("library-data");
  return data
    ? Promise.resolve(JSON.parse(data.textContent))
    : loadJSON(new URL("assets/catalog.json", siteRoot));
}

export function isTyping(target) {
  // A closed dialog can retain focus until the browser dispatches its close event.
  if (target.closest("dialog:not([open])")) return false;
  return target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
}

export function initShared() {
  const root = document.documentElement;
  const defaults = {
    face: "sans",
    measure: "normal",
    leading: "normal",
    wrap: false,
    cite: false,
    immersive: false,
  };
  const controls = document.querySelectorAll("[data-pref]");
  const warning = document.querySelector(".storage-warning");
  let size = 16;
  function applySize(n) {
    size = Number.isInteger(n) && n >= 14 && n <= 22 ? n : 16;
    root.style.fontSize = size + "px";
    document.getElementById("font-down").disabled = size <= 14;
    document.getElementById("font-reset").disabled = size === 16;
    document.getElementById("font-up").disabled = size >= 22;
  }
  function applyAppearance(values) {
    for (const field of controls) {
      const name = field.dataset.pref;
      if (field.type === "checkbox") {
        field.checked = values[name] === true;
        root.dataset[name] = String(field.checked);
      } else {
        field.value = values[name] || defaults[name];
        if (!field.value) field.value = defaults[name];
        root.dataset[name] = field.value;
      }
    }
    const exit = document.querySelector("#exit-focus");
    if (exit) exit.hidden = root.dataset.immersive !== "true";
  }
  function restore() {
    applySize(Number(local.get("font-size")));
    applyAppearance(local.read("appearance", {}));
  }
  restore();
  window.addEventListener("storage", (event) => {
    if (event.key == null || ["reading-room:font-size", "reading-room:appearance"].includes(event.key)) {
      document.dispatchEvent(new Event("beforelayout"));
      restore();
      document.dispatchEvent(new Event("afterlayout"));
    }
  });
  document.querySelectorAll("[data-font]").forEach((control) => {
    control.addEventListener("click", () => {
      document.dispatchEvent(new Event("beforelayout"));
      applySize(control.dataset.font === "reset" ? 16 : size + Number(control.dataset.font));
      if (!local.set("font-size", size)) warning.hidden = false;
      document.dispatchEvent(new Event("afterlayout"));
    });
  });

  function changeAppearance() {
    document.dispatchEvent(new Event("beforelayout"));
    const values = Object.fromEntries(
      Array.from(controls, (field) => [
        field.dataset.pref,
        field.type === "checkbox" ? field.checked : field.value,
      ]),
    );
    applyAppearance(values);
    if (!local.write("appearance", values)) warning.hidden = false;
    document.dispatchEvent(new Event("afterlayout"));
  }
  controls.forEach((control) => control.addEventListener("change", changeAppearance));
  // Switching focus mode can hide the very button that opened the settings.
  const settings = document.querySelector("#font-menu");
  settings.addEventListener("close", () => {
    if (document.querySelector("dialog[open]")) return;
    if (document.activeElement !== document.body && !settings.contains(document.activeElement)) return;
    const visible = Array.from(document.querySelectorAll('[data-open="font-menu"]')).find(
      (button) => button.getClientRects().length,
    );
    visible?.focus({ preventScroll: true });
  });
  document.querySelector("#exit-focus")?.addEventListener("click", () => {
    document.querySelector('[data-pref="immersive"]').checked = false;
    changeAppearance();
  });
  document.addEventListener("click", (event) => {
    const invoker = event.target.closest("[data-open]");
    const closer = event.target.closest("[data-close]");
    if (invoker) {
      const dialog = document.getElementById(invoker.dataset.open);
      dialog.dispatchEvent(new Event("prepare"));
      showDialog(dialog);
    }
    if (closer) {
      const dialog = closer.closest("dialog");
      if (dialog.dispatchEvent(new Event("cancel", { cancelable: true }))) dialog.close();
    }
    if (event.target.matches('dialog[closedby="any"]') && !("closedBy" in HTMLDialogElement.prototype)) {
      const rect = event.target.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        event.target.close();
    }
  });
}

export function enhance() {
  document.querySelectorAll("[data-enhance]").forEach((el) => {
    el.hidden = false;
  });
  document.documentElement.classList.add("enhanced");
}
