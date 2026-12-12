export function initViewer(article) {
  const viewer = document.querySelector("#viewer");
  const picture = viewer.querySelector("img");
  const scroll = viewer.querySelector(".image-scroll");
  const original = viewer.querySelector("#image-source");
  const caption = viewer.querySelector(".viewer-caption");
  const video = viewer.querySelector("#image-video");
  const levels = [1, 1.5, 2, 3, 4, 6];
  let level = 0;

  function resize(next = level) {
    level = Math.min(levels.length - 1, Math.max(0, next));
    const x = (scroll.scrollLeft + scroll.clientWidth / 2) / Math.max(1, scroll.scrollWidth);
    const y = (scroll.scrollTop + scroll.clientHeight / 2) / Math.max(1, scroll.scrollHeight);
    const ratio = picture.naturalWidth / (picture.naturalHeight || 1);
    const fit = Math.min(scroll.clientWidth, scroll.clientHeight * (ratio || 1));
    picture.style.width = fit * levels[level] + "px";
    scroll.scrollLeft = scroll.scrollWidth * x - scroll.clientWidth / 2;
    scroll.scrollTop = scroll.scrollHeight * y - scroll.clientHeight / 2;
    viewer.querySelector('[data-zoom="-1"]').disabled = level === 0;
    viewer.querySelector('[data-zoom="1"]').disabled = level === levels.length - 1;
    picture.style.cursor = level ? "zoom-out" : "zoom-in";
  }
  viewer.querySelectorAll("[data-zoom]").forEach((control) => {
    control.addEventListener("click", () =>
      resize(control.dataset.zoom === "reset" ? 0 : level + Number(control.dataset.zoom)),
    );
  });
  viewer.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey) return;
    if (event.key === "+" || event.key === "=") resize(level + 1);
    if (event.key === "-") resize(level - 1);
  });
  picture.addEventListener("click", () => resize(level ? 0 : 2));
  picture.addEventListener("load", () => {
    if (viewer.open) resize();
  });
  picture.addEventListener("error", () => {
    caption.textContent = "原图暂时无法加载";
  });
  window.addEventListener("resize", () => {
    if (viewer.open) resize();
  });
  viewer.addEventListener("close", () => {
    picture.removeAttribute("src");
  });
  article.addEventListener("click", (event) => {
    const link = event.target.closest("a.image-link");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const image = link.querySelector("img");
    caption.textContent = image.alt;
    picture.alt = image.alt;
    original.href = link.href;
    const replay = link.closest("figure")?.querySelector(".video-time");
    video.hidden = !link.dataset.video && !replay;
    if (!video.hidden) {
      video.href = link.dataset.video || replay.href;
      video.textContent = link.dataset.replay || "回看此处";
    }
    picture.src = link.href;
    viewer.showModal();
    resize(0);
  });
}
