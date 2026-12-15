import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

// Map SDK callbacks can measure a panel immediately after updating it.
// Reuse its React root so a data refresh keeps focus and component state.
const roots = new WeakMap();

export function renderInto(host, content) {
  let root = roots.get(host);
  if (!root) {
    root = createRoot(host);
    roots.set(host, root);
  }
  flushSync(() => root.render(content));
}

export function unmountFrom(host) {
  roots.get(host)?.unmount();
  roots.delete(host);
}
