/* Stable, classic-script entry point already used by the independent sites. */
(() => {
  function run() {
    if (!document.querySelector(".md-content__inner, .prose")) return;
    import("./external.js?v=6b60706dc99a5d0b")
      .then((module) => module.attachReader())
      .catch((error) => {
        console.error("阅读工具加载失败", error);
      });
  }
  if (document.readyState === "loading")
    document.addEventListener("DOMContentLoaded", run, { once: true });
  else run();
})();
