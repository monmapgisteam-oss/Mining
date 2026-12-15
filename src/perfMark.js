// Load-time marks, printed with ?debug in the URL.
const on = new URLSearchParams(location.search).has("debug");
const t0 = performance.now();
export function mark(name) {
  if (!on) return;
  const heap = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1e6) + "MB" : "";
  console.log(`[mark] ${((performance.now() - t0) / 1000).toFixed(1)}s ${heap} ${name}`);
}
