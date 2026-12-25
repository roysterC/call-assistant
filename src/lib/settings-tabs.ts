/**
 * The Settings page's tabs (src/app/(crm)/settings/page.tsx): which a salon has,
 * which one an address opens on, and what setup still needs, with the tab
 * each step is on.
 *
 * Grouped so each tab is one job: the salon's basics, its price list, its
 * people (with their photos and bios for the website), its website and
 * online booking, the deposits it asks for, how it talks to clients, and what it pays.
 */

export type SettingsTab = "salon" | "services" | "team" | "online" | "deposits" | "chats" | "plan";

/**
 * The tabs a salon has, in order. Services and online booking only with a
 * diary, which is what they feed; Team also for an owner without one, for
 * the team's logins.
 */
export function settingsTabs(s: { hasDiary: boolean; canEdit: boolean; deposits?: boolean }): SettingsTab[] {
  const tabs: SettingsTab[] = ["salon"];
  if (s.hasDiary) tabs.push("services");
  if (s.hasDiary || s.canEdit) tabs.push("team");
  // The website and online booking; its photos are the owner's alone, inside it.
  if (s.hasDiary) tabs.push("online");
  // Where this server can take them (src/lib/deposits/available.ts); the
  // owner's, whose bank account it is.
  if (s.hasDiary && s.canEdit && s.deposits) tabs.push("deposits");
  tabs.push("chats");
  // What the salon pays (src/lib/plan.ts): the owner's alone.
  if (s.canEdit) tabs.push("plan");
  return tabs;
}

/**
 * Anchors from before the tabs, and to sections inside one, that still need
 * to land on the right tab (old links to #team-logins).
 */
const ANCHORS: Record<string, SettingsTab> = {
  hours: "salon",
  "team-logins": "team",
  // The plan's AI tools, where the receptionist is asked for (onboarding's last screen).
  "ai-tools": "plan",
  // The Website tab, since merged into Website & booking; its team's photos and bios went to Team.
  website: "online",
  banner: "online",
  work: "online",
  "team-site": "team",
};

/** The tab "#team", "#team-logins" or "#hours" opens on; the first tab for anything else. */
export function tabFromHash(hash: string, available: SettingsTab[]): SettingsTab {
  const key = hash.replace(/^#/, "").trim().toLowerCase();
  const tab = (available as string[]).includes(key) ? (key as SettingsTab) : ANCHORS[key];
  return tab && available.includes(tab) ? tab : available[0];
}

export interface SetupStep {
  key: "services" | "team" | "hours";
  label: string;
  done: boolean;
  tab: SettingsTab;
  /** The section to scroll to on that tab. */
  anchor: string;
}

/**
 * What the diary needs before anything can be booked: the same three things
 * as bookingReadiness (src/lib/booking/readiness.ts), as steps to tick off.
 */
export function setupSteps(s: {
  serviceCount: number;
  teamReady: boolean;
  hoursOpen: boolean;
  staffPlural: string;
}): SetupStep[] {
  return [
    { key: "services", label: "Add your services", done: s.serviceCount > 0, tab: "services", anchor: "services" },
    { key: "team", label: `Add your ${s.staffPlural}`, done: s.teamReady, tab: "team", anchor: "people" },
    { key: "hours", label: "Set your opening hours", done: s.hoursOpen, tab: "salon", anchor: "hours" },
  ];
}
