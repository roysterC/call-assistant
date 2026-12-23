/**
 * Who each signed-in API route is for. A route that calls requireTenant is
 * owner-only unless it passes { members: true }; this list is where that
 * decision is written down, and the test fails if a route and the list
 * disagree — or a new route has not been decided at all.
 *
 *   members — the salon's staff as well as the owner: day-to-day work.
 *   owner   — the owner (admin) and super-admins: the salon's setup, its
 *             websites and chatbot, what it pays, and the persona reset.
 */

import { readdirSync, readFileSync, statSync } from "fs";
import { join, relative } from "path";
import { describe, expect, it } from "vitest";

type Access = "members" | "owner";

const ACCESS: Record<string, Partial<Record<string, Access>>> = {
  "appointments/[id]": { PATCH: "members" },
  "appointments/[id]/deposit": { GET: "members", POST: "members" },
  appointments: { GET: "members", PATCH: "members", POST: "members" },
  // Each person's own pop-ups and "new" colours.
  "booking-notices": { GET: "members", POST: "members" },
  // The bell: what is waiting on this person.
  "notifications": { GET: "members" },
  // Each person's own Getting started card: reading it, hiding it, ticking their phone.
  "getting-started": { GET: "members", PUT: "members" },
  callbacks: { GET: "members", PATCH: "members" },
  quotes: { GET: "members" },
  "quotes/[id]/send": { POST: "members" },
  // Deleting a client cannot be undone and changes past takings.
  "clients/[id]": { GET: "members", PATCH: "members", DELETE: "owner" },
  // Merging a duplicate moves everything and loses nothing: desk work.
  "clients/[id]/duplicate": { POST: "members", DELETE: "members" },
  clients: { GET: "members", POST: "members" },
  // Answered outside Kikai (in the WhatsApp app, by phone): desk work.
  "conversations/[id]/dealt": { PATCH: "members", DELETE: "members" },
  "conversations/[id]/handoff": { POST: "members" },
  "conversations/[id]/persona-reset": { PATCH: "owner" },
  "conversations/[id]/read": { PATCH: "members" },
  "conversations/[id]/reply": { POST: "members" },
  "conversations/[id]": { GET: "members" },
  "conversations/[id]/star": { PATCH: "members" },
  conversations: { GET: "members" },
  // The owner's question of the receptionist: is it earning its keep?
  "insights/booked": { GET: "owner" },
  me: { GET: "members", PUT: "members" },
  // What the salon pays: the owner's alone (Settings → Plan & billing).
  billing: { GET: "owner" },
  "billing/addons": { POST: "owner" },
  "billing/cancel": { POST: "owner" },
  "billing/checkout": { POST: "owner" },
  "billing/portal": { POST: "owner" },
  "billing/retry": { POST: "owner" },
  // Only where the plan stands, for the banner staff see too.
  "billing/state": { GET: "members" },
  // Staff see the salon is being set up; only the owner sets it up.
  onboarding: { GET: "members", PUT: "owner", POST: "owner" },
  // The salon's own Stripe account, for deposits: the owner's bank.
  "deposits/connect": { GET: "owner", POST: "owner" },
  // The salon's logins: the owner invites and removes staff (Settings).
  "team-logins": { GET: "owner", POST: "owner" },
  "team-logins/[id]": { DELETE: "owner" },
  "team-logins/members/[id]": { POST: "owner" },
  "team-logins/invitations/[id]": { POST: "owner", DELETE: "owner" },
  "phone-numbers": { GET: "members" },
  // Booking alerts on this person's own phone or computer.
  push: { DELETE: "members", GET: "members", POST: "members" },
  "push/test": { POST: "members" },
  // The lab is for super-admins; the route checks that after requireTenant,
  // in a helper both handlers share.
  "receptionist/lab": { helper: "owner" },
  "receptionist/voice-token": { POST: "owner" },
  sales: { GET: "members" },
  // Clients' reviews from the website: staff read them; the owner replies and reports.
  reviews: { GET: "members", PATCH: "owner" },
  settings: { GET: "members", PUT: "owner" },
  "time-blocks/[id]": { PATCH: "members", DELETE: "members" },
  "time-blocks": { GET: "members", POST: "members" },
  usage: { GET: "owner" },
  "voice-booking": { POST: "members", DELETE: "members" },
  "voice-booking/token": { POST: "members" },
  "voice-booking/speech": { GET: "members" },
  "settings/services/import": { POST: "owner" },
  // The salon's website photos (Settings › Website & booking, and Team): the owner's, as the rest of the site.
  // Staff see them (they're on the website) and add or remove their own team photo; the route checks it is theirs.
  "settings/photos": { GET: "members", POST: "members" },
  "settings/photos/[id]": { PATCH: "owner", DELETE: "members" },
  // Each person's own details on the team (Settings › Team): theirs to change, but not their access or email.
  "team/me": { GET: "members", PUT: "members" },
  "settings/photos/order": { PUT: "owner" },
  "chat-photos/[id]": { GET: "members" },
  // DELETE is requireSuperAdmin, so not listed here.
  "websites/[id]": { GET: "owner", PUT: "owner" },
  websites: { GET: "owner", POST: "owner" },
};

const API = join(__dirname, "..", "app", "api");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return routeFiles(path);
    return name === "route.ts" ? [path] : [];
  });
}

/**
 * For each exported handler that calls requireTenant, who it lets in. A call
 * outside the handlers (a helper they share) is listed as "helper", so it
 * cannot open a route to members unseen.
 */
function accessIn(source: string): Record<string, Access> {
  const found: Record<string, Access> = {};
  const [preamble, ...handlers] = source.split(/(?=^export async function )/m);
  const who = (code: string): Access =>
    /requireTenant\([^,)]+,\s*\{[^}]*members:\s*true/.test(code) ? "members" : "owner";
  if (preamble.includes("requireTenant(")) found.helper = who(preamble);
  for (const part of handlers) {
    const method = part.match(/^export async function (GET|POST|PUT|PATCH|DELETE)\(/)?.[1];
    if (!method || !part.includes("requireTenant(")) continue;
    found[method] = who(part);
  }
  return found;
}

describe("signed-in API routes", () => {
  const actual: Record<string, Record<string, Access>> = {};
  for (const file of routeFiles(API)) {
    const access = accessIn(readFileSync(file, "utf8"));
    if (Object.keys(access).length) {
      actual[relative(API, file).replace(/\/route\.ts$/, "")] = access;
    }
  }

  it("each let in exactly who the list says", () => {
    expect(actual).toEqual(ACCESS);
  });

  it("keep the salon's setup, websites, chatbot and charges from members", () => {
    expect(actual.settings.PUT).toBe("owner");
    expect(actual["settings/services/import"].POST).toBe("owner");
    expect(actual.usage.GET).toBe("owner");
    expect(Object.values(actual.websites)).not.toContain("members");
    expect(Object.values(actual["websites/[id]"])).not.toContain("members");
  });
});
