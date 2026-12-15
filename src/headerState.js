import { useSyncExternalStore } from "react";

// The map supplies its callbacks and data after the header has hydrated.
const initial = { holes: [], user: null, requireLogin: false, loginError: false };
let snapshot = initial;
const subscribers = new Set();

function subscribe(listener) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

export function updateHeader(changes) {
  snapshot = { ...snapshot, ...changes };
  subscribers.forEach((notify) => notify());
}

export function useHeaderState() {
  return useSyncExternalStore(subscribe, () => snapshot, () => initial);
}
