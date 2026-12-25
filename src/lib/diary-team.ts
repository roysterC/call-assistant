"use client";

/**
 * Whose columns the diary shows, shared between the diary and the desktop
 * menu's Team list (src/components/dashboard/sidebar.tsx).
 *
 * The diary publishes its team as it loads it; the menu lists them while the
 * diary is open and ticks or unticks a column. Who is hidden is remembered in
 * this browser, by name: a desk that never looks at the owner's column keeps
 * it hidden on every visit. Storage can be missing or refuse (private
 * windows), so every read and write is guarded and everyone is simply shown.
 */

import { useSyncExternalStore } from "react";

export interface DiaryTeamMember {
  /** Their permanent id, for their photo. */
  id?: string;
  name: string;
  colour?: string;
  worksToday: boolean;
  former?: boolean;
}

const HIDDEN_KEY = "diary-hidden-stylists";
const listeners = new Set<() => void>();

let team: DiaryTeamMember[] = [];
let hidden: readonly string[] | null = null;

function readHidden(): readonly string[] {
  if (hidden) return hidden;
  try {
    const raw = JSON.parse(window.localStorage.getItem(HIDDEN_KEY) ?? "[]");
    hidden = Array.isArray(raw) ? raw.filter((n): n is string => typeof n === "string") : [];
  } catch {
    hidden = [];
  }
  return hidden;
}

function emit() {
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

const EMPTY: readonly string[] = [];

/** The diary's team, for the menu; empty while no diary is open. */
export function useDiaryTeam(): DiaryTeamMember[] {
  return useSyncExternalStore(subscribe, () => team, () => team);
}

/** The names unticked in the menu, lower-cased. */
export function useHiddenStylists(): readonly string[] {
  return useSyncExternalStore(subscribe, readHidden, () => EMPTY);
}

/** Called by the diary whenever its columns change, and with [] as it closes. */
export function publishDiaryTeam(next: DiaryTeamMember[]) {
  const same =
    next.length === team.length &&
    next.every((m, i) => {
      const o = team[i];
      return o.id === m.id && o.name === m.name && o.colour === m.colour && o.worksToday === m.worksToday && o.former === m.former;
    });
  if (same) return;
  team = next;
  emit();
}

/**
 * Show or hide someone's column. The last one shown cannot be hidden: a diary
 * with no columns looks broken, not filtered.
 */
export function toggleStylist(name: string) {
  const key = name.toLowerCase();
  const now = readHidden();
  const isHidden = now.includes(key);
  if (!isHidden) {
    const shown = team.filter((m) => !now.includes(m.name.toLowerCase()));
    if (shown.length <= 1) return;
  }
  hidden = isHidden ? now.filter((n) => n !== key) : [...now, key];
  try {
    window.localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden));
  } catch {
    // Not remembered, but hidden for this visit.
  }
  emit();
}
