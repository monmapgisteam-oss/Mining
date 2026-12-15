import type { Collar } from "./drillholes";
import { useSyncExternalStore } from "react";

// The map supplies its callbacks and data after the header has hydrated.
export type LoginStatus = "checking" | "ready" | "unconfigured" | "unavailable" | "signing-in" | "blocked" | "cancelled" | "failed" | "signed-in";
export interface HeaderState {
  holes: Collar[];
  onSelect?: (id: string) => void;
  onPreview?: (hole: Collar | null) => void;
  user: { username: string; fullName?: string | null; thumbnailUrl?: string | null } | null;
  requireLogin: boolean;
  loginStatus: LoginStatus;
  signIn?: (options?: { redirect?: boolean }) => Promise<void>;
  signOut?: () => void;
  portalName?: string | null;
  portalUrl?: string;
}

const initial: HeaderState = {
  holes: [],
  user: null,
  requireLogin: process.env.NEXT_PUBLIC_REQUIRE_LOGIN === "true",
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
