import type { Collar } from "./drillholes";
import { useSyncExternalStore } from "react";

// The map supplies its callbacks and data after the header has hydrated.
export type LoginStatus = "checking" | "ready" | "unconfigured" | "unavailable" | "signing-in" | "blocked" | "cancelled" | "failed" | "denied" | "signed-in";
export interface HeaderState {
  holes: Collar[];
  onSelect?: (id: string) => void;
  onPreview?: (hole: Collar | null) => void;
  user: { username: string; fullName?: string | null; thumbnailUrl?: string | null } | null;
  loginStatus: LoginStatus;
  signIn?: (options?: { redirect?: boolean }) => Promise<void>;
  signOut?: () => void;
  portalName?: string | null;
  portalUrl?: string;
}

const initial: HeaderState = {
  holes: [],
  user: null,
  loginStatus: "checking",
};
let snapshot = initial;
const subscribers = new Set<() => void>();

function subscribe(listener: () => void) {
  subscribers.add(listener);
  return () => subscribers.delete(listener);
}

export function updateHeader(changes: Partial<HeaderState>) {
  snapshot = { ...snapshot, ...changes };
  subscribers.forEach((notify) => notify());
}

export function useHeaderState() {
  return useSyncExternalStore(subscribe, () => snapshot, () => initial);
}
