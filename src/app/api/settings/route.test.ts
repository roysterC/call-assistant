import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Saving the team from Settings: a page opened before technicians had ids is
 * refused rather than turning a rename into someone new, and the team is
 * written to its records and the saved list in one go. The database is an
 * in-memory stand-in.
 */

type Row = Record<string, unknown> & { id: string };
const db = vi.hoisted(() => ({ technician: [] as Row[], settings: [] as Row[], seq: 0, transactions: [] as unknown[] }));

// Billing the team's size runs after the response, outside these tests.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: () => {} }));
vi.mock("@/lib/plan-access", () => ({ loadPlan: async () => null, refuseIfRestricted: async () => null }));
// Invitations and ending access (src/lib/team-access.ts) are tested on their own; here, what they were asked.
const access = vi.hoisted(() => ({ invited: [] as unknown[], ended: [] as unknown[] }));
vi.mock("@/lib/team-access", async (orig) => ({
  ...(await orig<typeof import("@/lib/team-access")>()),
  inviteTeam: async (input: { team: unknown[] }) => {
    access.invited.push(input.team);
    return [];
  },
  endAccess: async (_db: unknown, _org: string, ids: string[]) => {
    access.ended.push(ids);
    return 0;
  },
}));

vi.mock("@/lib/tenant", () => ({
  requireTenant: async () => ({ organizationId: "org", role: "admin", isSuperAdmin: false }),
  isErrorResponse: () => false,
}));

const synced: string[] = [];
vi.mock("@/lib/services-backfill", () => ({
  syncSalonServices: async (_tx: unknown, organizationId: string) => {
    synced.push(organizationId);
    return true;
  },
}));
vi.mock("@/lib/prisma", () => {
  const where = (r: Row, w: Record<string, unknown>) =>
    Object.entries(w).every(([k, v]) => (v === null ? r[k] == null : typeof v === "object" ? true : r[k] === v));
  const technician = {
    findMany: async ({ where: w = {} }: { where?: Record<string, unknown> } = {}) =>
      db.technician.filter((r) => where(r, w)).sort((a, b) => Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0)),
    count: async ({ where: w }: { where: Record<string, unknown> }) => db.technician.filter((r) => where(r, w)).length,
    create: async ({ data }: { data: Record<string, unknown> }) => {
      const r = { id: `t${++db.seq}`, archivedAt: null, ...data } as Row;
      db.technician.push(r);
      return r;
    },
    update: async ({ where: w, data }: { where: { id: string }; data: Record<string, unknown> }) =>
      Object.assign(db.technician.find((r) => r.id === w.id)!, data),
  };
  const none = { updateMany: async () => ({ count: 0 }) };
  const organizationSettings = {
    findUnique: async () => db.settings[0] ?? null,
    upsert: async ({ update, create }: { update: Record<string, unknown>; create: Record<string, unknown> }) => {
      if (db.settings[0]) Object.assign(db.settings[0], update);
      else db.settings.push({ id: "s", ...create });
      return db.settings[0];
    },
  };
  const client = { technician, organizationSettings, appointment: none, timeBlock: none, callback: none, rebookText: none };
  return {
    prisma: {
      ...client,
      $transaction: async (fn: (tx: typeof client) => unknown, opts: unknown) => {
        db.transactions.push(opts);
        return fn(client);
      },
    },
  };
});

import { PUT } from "./route";

const put = (body: unknown) =>
  PUT(new Request("http://x/api/settings", { method: "PUT", body: JSON.stringify(body) }) as never);
const member = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  email: `${name.toLowerCase()}@salon.test`,
  workingDays: [],
  services: [],
  ...extra,
});

beforeEach(() => {
  db.technician = [];
  db.settings = [{ id: "s", organizationId: "org", businessHours: null, teamMembers: [] }];
  db.transactions = [];
  access.invited = [];
  access.ended = [];
  synced.length = 0;
});

describe("PUT /api/settings, the service tables", () => {
  it("syncs them in the same save when the team or price list changes, and not otherwise", async () => {
    expect((await put({ teamMembers: [member("Mai")] })).status).toBe(200);
    expect(synced).toEqual(["org"]);
    expect(db.settings[0].servicesMigratedAt).toBeNull();
    synced.length = 0;
    expect((await put({ businessName: "New name" })).status).toBe(200);
    expect(synced).toEqual([]);
  });
});

describe("PUT /api/settings, the team's emails", () => {
  it("asks for an email for anyone new, and invites them once saved", async () => {
    const res = await put({ teamMembers: [member("Mai"), { name: "Kim", workingDays: [], services: [] }] });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "teamEmail", name: "Kim" });
    expect(db.technician).toHaveLength(0);

    expect((await put({ teamMembers: [member("Mai"), member("Kim")] })).status).toBe(200);
    expect(access.invited).toHaveLength(1);
  });

  it("refuses an address that is not one, or two people with one", async () => {
    expect(await (await put({ teamMembers: [member("Mai", { email: "mai@" })] })).json()).toMatchObject({ code: "teamEmailBad" });
    expect(await (await put({ teamMembers: [member("Mai"), member("Kim", { email: "MAI@salon.test" })] })).json()).toMatchObject({
      code: "teamEmailTwice",
      name: "Kim",
    });
  });

  it("leaves someone from before, without an email, as they are", async () => {
    db.technician.push({ id: "t1", organizationId: "org", name: "Old", archivedAt: null });
    expect((await put({ teamMembers: [{ id: "t1", name: "Old", workingDays: [], services: [] }] })).status).toBe(200);
  });

  it("ends the access of anyone taken off", async () => {
    db.technician.push(
      { id: "t1", organizationId: "org", name: "Mai", archivedAt: null },
      { id: "t2", organizationId: "org", name: "Kim", archivedAt: null }
    );
    await put({ teamMembers: [member("Mai", { id: "t1" })] });
    expect(access.ended).toEqual([["t2"]]);
  });
});

describe("PUT /api/settings, the team", () => {
  it("gives a first team its ids, on its records and the saved list alike", async () => {
    const res = await put({ teamMembers: [member("Mai", { role: "Owner" }), member("Kim", { takesBookings: false })] });
    expect(res.status).toBe(200);
    const saved = (await res.json()).settings.teamMembers;
    expect(saved.map((t: Row) => t.id)).toEqual(db.technician.map((t) => t.id));
    expect(db.technician[0]).toMatchObject({ name: "Mai", role: "Owner", takesBookings: true });
    expect(db.technician[1]).toMatchObject({ name: "Kim", takesBookings: false });
    expect(db.settings[0].teamMembers).toEqual(saved);
    // Longer than the five seconds a rename of a busy technician can need.
    expect(db.transactions[0]).toMatchObject({ timeout: expect.any(Number) });
  });

  it("refuses a list from a page opened before ids, rather than make a renamed technician someone new", async () => {
    await put({ teamMembers: [member("Lan")] });
    const res = await put({ teamMembers: [member("Lan Nguyen")] });
    expect(res.status).toBe(409);
    expect(db.technician).toHaveLength(1);
    expect(db.technician[0].name).toBe("Lan");
  });

  it("renames her on the same record when the page sends her id", async () => {
    const first = (await (await put({ teamMembers: [member("Lan")] })).json()).settings.teamMembers;
    const res = await put({ teamMembers: [{ ...first[0], name: "Lan Nguyen" }] });
    expect(res.status).toBe(200);
    expect(db.technician).toHaveLength(1);
    expect(db.technician[0]).toMatchObject({ id: first[0].id, name: "Lan Nguyen" });
  });

  it("refuses two technicians with one name", async () => {
    const res = await put({ teamMembers: [member("Lan"), member("lan")] });
    expect(res.status).toBe(400);
    expect(db.technician).toHaveLength(0);
  });
});
