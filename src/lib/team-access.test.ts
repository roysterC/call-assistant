import { beforeEach, describe, expect, it, vi } from "vitest";

/** Everyone on the team signs in as themselves: their email, their invitation, their login going with them. */

const db = vi.hoisted(() => ({
  technicians: [] as Array<Record<string, unknown>>,
  sent: [] as Array<Record<string, unknown>>,
  emailOn: true,
  answer: { ok: true } as Record<string, unknown>,
  revoked: [] as unknown[],
  deleted: [] as unknown[],
}));

vi.mock("@/lib/prisma", () => ({
  prisma: {
    technician: {
      findMany: vi.fn(async ({ where }: { where: { id?: { in: string[] }; userId?: unknown } }) =>
        db.technicians.filter((t) => (!where.id || where.id.in.includes(t.id as string)) && (where.userId !== null || !t.userId))
      ),
    },
    invitation: { updateMany: vi.fn(async (a: unknown) => (db.revoked.push(a), { count: 1 })) },
    user: { deleteMany: vi.fn(async (a: unknown) => (db.deleted.push(a), { count: 1 })) },
  },
}));
vi.mock("@/lib/email", () => ({ emailAvailable: () => db.emailOn }));
vi.mock("@/lib/invitations", async (orig) => ({
  ...(await orig<typeof import("@/lib/invitations")>()),
  emailInvitation: vi.fn(async (input: Record<string, unknown>) => {
    db.sent.push(input);
    return db.answer;
  }),
}));

import { accessProblem, endAccess, inviteTeam, teamEmailProblem } from "@/lib/team-access";
import { prisma } from "@/lib/prisma";

const NOW = new Date("2026-12-19T10:00:00Z");
const open = { email: "lan@salon.test", acceptedAt: null, revokedAt: null, expiresAt: new Date("2026-12-24T10:00:00Z") };

beforeEach(() => {
  db.technicians = [];
  db.sent = [];
  db.emailOn = true;
  db.answer = { ok: true };
  db.revoked = [];
  db.deleted = [];
});

describe("teamEmailProblem", () => {
  const p = (name: string, extra: Record<string, unknown> = {}) => ({ name, workingDays: [], services: [], ...extra });
  it("asks anyone new for an email, and not someone from before", () => {
    expect(teamEmailProblem([p("Lan")])).toEqual({ code: "teamEmail", name: "Lan" });
    expect(teamEmailProblem([p("Lan", { id: "t1" })])).toBeNull();
    // The owner, put on the team as their own login.
    expect(teamEmailProblem([p("Mai", { userId: "u1" })])).toBeNull();
  });
  it("wants an address that is one, and one each", () => {
    expect(teamEmailProblem([p("Lan", { email: "lan@" })])).toEqual({ code: "teamEmailBad", name: "Lan" });
    expect(teamEmailProblem([p("Lan", { email: "a@b.co" }), p("Kim", { email: " A@B.co " })])).toEqual({ code: "teamEmailTwice", name: "Kim" });
    expect(teamEmailProblem([p("Lan", { email: "lan@b.co" }), p("Kim", { email: "kim@b.co" })])).toBeNull();
  });
});

describe("inviteTeam", () => {
  const run = () => inviteTeam({ organizationId: "org", team: [{ id: "t1", name: "Lan", workingDays: [], services: [] }], origin: "https://app", createdById: "u1", now: NOW });

  it("emails someone new on the team their invitation, naming them", async () => {
    db.technicians = [{ id: "t1", name: "Lan", email: "Lan@Salon.test", invitations: [] }];
    expect(await run()).toEqual([{ id: "t1", name: "Lan", email: "lan@salon.test", outcome: "sent" }]);
    expect(db.sent[0]).toMatchObject({ email: "lan@salon.test", role: "member", technicianId: "t1", origin: "https://app" });
  });

  it("does not email them again while their link still works, but does at a new address", async () => {
    db.technicians = [{ id: "t1", name: "Lan", email: "lan@salon.test", invitations: [open] }];
    expect(await run()).toEqual([]);
    db.technicians = [{ id: "t1", name: "Lan", email: "lan.tran@salon.test", invitations: [open] }];
    expect(await run()).toMatchObject([{ outcome: "sent", email: "lan.tran@salon.test" }]);
  });

  it("says when the address has a login at another salon", async () => {
    db.technicians = [{ id: "t1", name: "Lan", email: "lan@salon.test", invitations: [] }];
    db.answer = { ok: false, code: "taken", status: 409, error: "" };
    expect(await run()).toMatchObject([{ outcome: "taken" }]);
  });

  it("sends nothing without email, for the drawer's link instead", async () => {
    db.technicians = [{ id: "t1", name: "Lan", email: "lan@salon.test", invitations: [] }];
    db.emailOn = false;
    expect(await run()).toMatchObject([{ outcome: "noEmail" }]);
    expect(db.sent).toHaveLength(0);
  });
});

describe("endAccess", () => {
  it("withdraws the invitations of those taken off, and removes a member of staff's login", async () => {
    db.technicians = [{ id: "t2", userId: "u2" }];
    await endAccess(prisma, "org", ["t2"], NOW);
    expect(db.revoked[0]).toMatchObject({ where: { technicianId: { in: ["t2"] }, acceptedAt: null, revokedAt: null }, data: { revokedAt: NOW } });
    // Only a member's: an owner's login stays.
    expect(db.deleted[0]).toEqual({ where: { id: { in: ["u2"] }, organizationId: "org", role: "member" } });
  });

  it("does nothing for nobody", async () => {
    expect(await endAccess(prisma, "org", [])).toBe(0);
    expect(db.revoked).toHaveLength(0);
  });
});

describe("accessProblem", () => {
  const fake = (users: Array<{ id: string; role: string }>) =>
    ({ user: { findMany: async () => users } }) as unknown as Parameters<typeof accessProblem>[0];
  const owners = [{ id: "u1", role: "admin" }, { id: "u2", role: "member" }];

  it("refuses to leave the salon without an owner", async () => {
    expect(await accessProblem(fake(owners), "o", [{ name: "Linh", userId: "u1", access: "staff", workingDays: [], services: [] }])).toBe("lastOwner");
  });

  it("lets an owner move to Staff once someone else is an owner", async () => {
    const team = [
      { name: "Linh", userId: "u1", access: "staff" as const, workingDays: [], services: [] },
      { name: "Mai", userId: "u2", access: "owner" as const, workingDays: [], services: [] },
    ];
    expect(await accessProblem(fake(owners), "o", team)).toBeNull();
  });
});
