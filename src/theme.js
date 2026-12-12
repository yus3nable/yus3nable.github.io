// Apply preferences before first paint, also when the deferred reader cannot start.
(() => {
  "use strict";
  const key = "reading-room:theme";
  const root = document.documentElement;
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  let preference;
  try {
    preference = localStorage.getItem(key);
    const size = Number(localStorage.getItem("reading-room:font-size"));
    if (Number.isInteger(size) && size >= 14 && size <= 22) root.style.fontSize = size + "px";
    const style = JSON.parse(localStorage.getItem("reading-room:appearance"));
    for (const name of ["leading", "measure", "face", "wrap"]) {
      if (style?.[name] != null) root.dataset[name] = String(style[name]);
    }
  } catch (error) {
    console.warn("无法读取显示偏好", error);
  }

  function apply() {
    const dark = preference === "dark" || (preference !== "light" && system.matches);
    root.dataset.theme = dark ? "dark" : "light";
    document.querySelectorAll(".theme-toggle").forEach((button) => {
      const label = dark ? "切换到日间模式" : "切换到夜间模式";
      button.setAttribute("aria-label", label);
      button.setAttribute("title", label);
      button.setAttribute("aria-pressed", String(dark));
    });
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.content = dark ? "#20211e" : "#faf9f5";
    const choice = document.querySelector("#theme-choice");
    if (choice) choice.value = ["dark", "light"].includes(preference) ? preference : "system";
  }

  function choose(value) {
    preference = value;
    try {
      if (value === "system") localStorage.removeItem(key);
      else localStorage.setItem(key, value);
    } catch (error) {
      console.warn("无法保存主题偏好", error);
      const warning = document.querySelector(".storage-warning");
      if (warning) warning.hidden = false;
    }
    apply();
  }

  apply();
  document.addEventListener("DOMContentLoaded", apply);
  document.addEventListener("click", (event) => {
    if (event.target.closest(".theme-toggle")) choose(root.dataset.theme === "dark" ? "light" : "dark");
  });
  document.addEventListener("change", (event) => {
    if (event.target.id === "theme-choice") choose(event.target.value);
  });
  system.addEventListener("change", () => {
    if (preference !== "dark" && preference !== "light") apply();
  });
  window.addEventListener("storage", (event) => {
    if (event.key === key || event.key === null) {
      preference = event.newValue;
      apply();
    }
  });
})();
