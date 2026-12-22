let current = location.pathname + location.search;
let watchdog: number | undefined;
function clear() {
  window.clearTimeout(watchdog);
  delete document.documentElement.dataset.navigating;
}
window.addEventListener("pageshow", clear);
window.addEventListener("sr:navigated", () => {
  current = location.pathname + location.search;
  clear();
});
export function onRouterTransitionStart(url: string) {
  clear();
  const next = new URL(url, location.href);
  if (next.pathname + next.search === current) return;
  document.documentElement.dataset.navigating = "true";
  watchdog = window.setTimeout(clear, 15000);
}
