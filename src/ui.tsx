import { flushSync } from "react-dom";
import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

// Map SDK callbacks can measure a panel immediately after updating it.
// Reuse its React root so a data refresh keeps focus and component state.
const roots = new WeakMap<Element, Root>();

export function renderInto(host: Element, content: ReactNode) {
  let root = roots.get(host);
  if (!root) {
    root = createRoot(host);
    roots.set(host, root);
  }
  flushSync(() => root.render(content));
}

export function unmountFrom(host: Element) {
  roots.get(host)?.unmount();
  roots.delete(host);
}
