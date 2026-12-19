import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A salon signing itself up: a login waiting for its code, the code, then the
 * salon on its trial and onboarding next.
 */

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  orgs: [] as Row[],
  users: [] as Row[],
  tokens: [] as Row[],
  sent: [] as Array<{ to: string; text: string; subject: string }>,
}));

/** The few where-clauses the code uses: equality, null, lt/gt on dates and numbers. */
function matches(row: Row, where: Row): boolean {
  return Object.entries(where).every(([k, v]) => {
    const have = row[k] ?? null;
    if (v && typeof v === "object" && !(v instanceof Date)) {
      const c = v as { lt?: Date | number; gt?: Date | number };
      if (c.lt !== undefined && !(have !== null && (have as number) < (c.lt as number))) return false;
      if (c.gt !== undefined && !(have !== null && (have as number) > (c.gt as number))) return false;
      return true;
    }
    return have === v || (have instanceof Date && v instanceof Date && have.getTime() === v.getTime());
  });
}
function newest(rows: Row[]) {
  return [...rows].sort((a, b) => (b.createdAt as Date).getTime() - (a.createdAt as Date).getTime());
}
function apply(row: Row, data: Row) {
  for (const [k, v] of Object.entries(data)) {
    row[k] = v && typeof v === "object" && "increment" in (v as Row) ? (row[k] as number) + ((v as { increment: number }).increment) : v;
  }
}

vi.mock("@/lib/prisma", () => {
  const clock = { now: () => new Date() };
  const tx = {
    organization: {
      findUnique: vi.fn(async ({ where }: { where: { slug: string } }) => db.orgs.find((o) => o.slug === where.slug) ?? null),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const o: Row = { id: `org${db.orgs.length + 1}`, ...data };
        db.orgs.push(o);
        return { id: o.id, name: o.name };
      }),
    },
    user: {
      findUnique: vi.fn(async ({ where }: { where: { email?: string; id?: string } }) =>
        db.users.find((u) => (where.id ? u.id === where.id : u.email === where.email)) ?? null
      ),
      create: vi.fn(async ({ data }: { data: Row }) => {
        const u = { id: `u${db.users.length + 1}`, emailVerified: null, createdAt: clock.now(), ...data };
        db.users.push(u);
        return { id: u.id };
      }),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: Row }) => {
        const u = db.users.find((x) => x.id === where.id)!;
        apply(u, data);
        return u;
      }),
      delete: vi.fn(async ({ where }: { where: { id: string } }) => {
        db.users = db.users.filter((u) => u.id !== where.id);
        db.tokens = db.tokens.filter((t) => t.userId !== where.id);
      }),
      deleteMany: vi.fn(async ({ where }: { where: Row }) => {
        const gone = db.users.filter((u) => matches(u, where));
        db.users = db.users.filter((u) => !gone.includes(u));
        db.tokens = db.tokens.filter((t) => !gone.some((u) => u.id === t.userId));
        return { count: gone.length };
      }),
    },
    authToken: {
      // Copies, as Prisma gives: a later update does not change a row already read.
      findFirst: vi.fn(async ({ where }: { where: Row }) => {
        const row = newest(db.tokens.filter((t) => matches(t, where)))[0];
        return row ? { ...row } : null;
      }),
      findMany: vi.fn(async ({ where }: { where: Row }) => newest(db.tokens.filter((t) => matches(t, where)))),
      create: vi.fn(async ({ data }: { data: Row }) => {
        db.tokens.push({ id: `t${db.tokens.length + 1}`, usedAt: null, attempts: 0, createdAt: clock.now(), ...data });
      }),
      updateMany: vi.fn(async ({ where, data }: { where: Row; data: Row }) => {
        const hit = db.tokens.filter((t) => matches(t, where));
        hit.forEach((t) => apply(t, data));
        return { count: hit.length };
      }),
    },
  };
  return {
    clock,
    prisma: {
      ...tx,
      $transaction: async (arg: unknown) => (typeof arg === "function" ? (arg as (t: typeof tx) => unknown)(tx) : Promise.all(arg as unknown[])),
    },
  };
});
vi.mock("@/lib/password", () => ({
  hashPassword: async () => "hash",
  validatePassword: (p: string) => (p.length < 8 ? "Use at least 8 characters." : null),
}));
vi.mock("@/lib/email", async (orig) => ({
  ...(await orig<typeof import("@/lib/email")>()),
  sendEmail: vi.fn(async (e: { to: string; text: string; subject: string }) => {
    db.sent.push(e);
    return { ok: true, id: null };
  }),
}));

import {
  cancelPendingSignup,
  confirmSignup,
  createPendingSignup,
  freeSlug,
  pendingSignup,
  purgeStalePendingSignups,
  sendSignupCode,
  signUpWithGoogle,
  slugFrom,
  slugMadeFrom,
} from "@/lib/signup";

const NOW = new Date("2026-12-01T10:00:00Z");
const good = { email: " Mai@Example.com ", password: "long enough", language: "vi", now: NOW };
const later = (s: number) => new Date(NOW.getTime() + s * 1000);
/** The code in the last email sent. */
const lastCode = () => /\b(\d{6})\b/.exec(db.sent.at(-1)!.text)![1];

beforeEach(async () => {
  db.orgs = [];
  db.users = [];
  db.tokens = [];
  db.sent = [];
  const m = (await import("@/lib/prisma")) as unknown as { clock: { now: () => Date } };
  m.clock.now = () => NOW;
});

async function at(when: Date) {
  const m = (await import("@/lib/prisma")) as unknown as { clock: { now: () => Date } };
  m.clock.now = () => when;
}

describe("signing up", () => {
  it("makes only a login waiting for its code, and emails the code", async () => {
    const r = await createPendingSignup(good);
    expect(r).toMatchObject({ ok: true, email: "mai@example.com" });
    expect(db.orgs).toHaveLength(0);
    expect(db.users[0]).toMatchObject({ email: "mai@example.com", role: "admin", organizationId: null, emailVerified: null, language: "vi" });
    expect(db.sent[0].to).toBe("mai@example.com");
    expect(db.sent[0].subject).toContain(lastCode());
    // Only a salted hash is kept, never the code.
    expect(String(db.tokens[0].tokenHash)).not.toContain(lastCode());
    expect(db.tokens[0]).toMatchObject({ purpose: "signup", expiresAt: later(15 * 60) });
  });

  it("refuses an email that already has a login", async () => {
    db.users.push({ id: "x", email: "mai@example.com", organizationId: "other", role: "admin" });
    expect(await createPendingSignup(good)).toMatchObject({ ok: false, status: 409, code: "taken" });
    expect(db.sent).toHaveLength(0);
  });

  it("replaces a sign-up never confirmed, and a login left by a deleted salon", async () => {
    db.users.push({ id: "old", email: "mai@example.com", organizationId: null, role: "admin", emailVerified: null });
    expect(await createPendingSignup(good)).toMatchObject({ ok: true });
    expect(db.users).toHaveLength(1);
    expect(db.users[0].id).not.toBe("old");
  });

  it("says what is wrong", async () => {
    expect(await createPendingSignup({ ...good, email: "nope" })).toMatchObject({ ok: false, code: "email" });
    expect(await createPendingSignup({ ...good, password: "short" })).toMatchObject({ ok: false, code: "weak" });
  });
});

describe("the code", () => {
  it("makes the salon on a 14-day trial from the moment it is typed in, and confirms the login", async () => {
    const { userId } = (await createPendingSignup(good)) as { userId: string };
    const code = lastCode();
    const r = await confirmSignup(userId, `${code.slice(0, 3)} ${code.slice(3)}`, later(120));
    expect(r).toMatchObject({ ok: true, organizationId: "org1", email: "mai@example.com" });
    expect(db.orgs[0]).toMatchObject({
      name: "",
      needsOnboarding: true,
      onboardingStep: "salon",
      billingStatus: "trialing",
      trialEndsAt: new Date(later(120).getTime() + 14 * 864e5),
    });
    // A placeholder address, which naming the salon moves.
    expect(slugMadeFrom(db.orgs[0].slug as string, "")).toBe(true);
    // An empty price list, on its tables from the start.
    expect((db.orgs[0].settings as { create: { servicesMigratedAt: unknown } }).create.servicesMigratedAt).toBeInstanceOf(Date);
    expect(db.users[0]).toMatchObject({ organizationId: "org1", emailVerified: later(120) });
  });

  it("works once", async () => {
    const { userId } = (await createPendingSignup(good)) as { userId: string };
    const code = lastCode();
    await confirmSignup(userId, code, later(60));
    expect(await confirmSignup(userId, code, later(61))).toMatchObject({ ok: false, code: "done" });
    expect(db.orgs).toHaveLength(1);
  });

  it("counts wrong guesses, and the last one ends it", async () => {
    const { userId } = (await createPendingSignup(good)) as { userId: string };
    const code = lastCode();
    const wrong = code === "000000" ? "111111" : "000000";
    expect(await confirmSignup(userId, wrong, later(10))).toMatchObject({ ok: false, code: "wrong", left: 4 });
    for (let i = 0; i < 3; i++) await confirmSignup(userId, wrong, later(10));
    expect(await confirmSignup(userId, wrong, later(10))).toMatchObject({ ok: false, code: "gone" });
    // Even the right one, now.
    expect(await confirmSignup(userId, code, later(10))).toMatchObject({ ok: false, code: "gone" });
    expect(db.orgs).toHaveLength(0);
  });

  it("expires", async () => {
    const { userId } = (await createPendingSignup(good)) as { userId: string };
    expect(await confirmSignup(userId, lastCode(), later(15 * 60 + 1))).toMatchObject({ ok: false, code: "gone" });
  });

  it("is replaced by a new one, no sooner than a minute on, and at most five an hour", async () => {
    const { userId } = (await createPendingSignup(good)) as { userId: string };
    const first = lastCode();
    await at(later(30));
    expect(await sendSignupCode(userId, later(30))).toMatchObject({ ok: false, code: "wait", left: 30 });
    expect(await pendingSignup(userId, later(30))).toEqual({ email: "mai@example.com", resendIn: 30 });
    for (let i = 1; i <= 4; i++) {
      await at(later(i * 61));
      expect(await sendSignupCode(userId, later(i * 61))).toEqual({ ok: true });
    }
    await at(later(6 * 61));
    expect(await sendSignupCode(userId, later(6 * 61))).toMatchObject({ ok: false, code: "tooMany" });
    const newestCode = lastCode();
    if (first !== newestCode) expect(await confirmSignup(userId, first, later(6 * 61))).toMatchObject({ ok: false });
    expect(await confirmSignup(userId, newestCode, later(6 * 61))).toMatchObject({ ok: true });
  });
});

describe("change email, and clearing up", () => {
  it("takes away a login waiting for its code, and nothing else", async () => {
    const { userId } = (await createPendingSignup(good)) as { userId: string };
    db.users.push({ id: "owner", email: "x@y.z", organizationId: "o", role: "admin", emailVerified: null });
    expect(await cancelPendingSignup("owner")).toBe(false);
    expect(await cancelPendingSignup(userId)).toBe(true);
    expect(db.users.map((u) => u.id)).toEqual(["owner"]);
    expect(db.tokens).toHaveLength(0);
  });

  it("clears sign-ups never confirmed after a week", async () => {
    await createPendingSignup(good);
    expect(await purgeStalePendingSignups(later(6 * 86400))).toBe(0);
    expect(await purgeStalePendingSignups(later(8 * 86400))).toBe(1);
    expect(db.users).toHaveLength(0);
  });
});

describe("the salon's web address", () => {
  it("is made from its name", () => {
    expect(slugFrom("Mai Nails & Spa")).toBe("mai-nails-spa");
    expect(slugFrom("Tiệm Nail Đẹp")).toBe("tiem-nail-dep");
  });

  it("is one nobody has, and never one of Kikai's own", async () => {
    db.orgs.push({ slug: "mai-nails" });
    expect(await freeSlug("Mai Nails")).toBe("mai-nails-2");
    expect(await freeSlug("Book")).toBe("book-2");
    expect(await freeSlug("123")).toBe("salon-123");
  });
});

describe("slugMadeFrom", () => {
  it("knows its own addresses, with a number or the salon- start", () => {
    expect(slugMadeFrom("mai-nails-spa", "Mai Nails & Spa")).toBe(true);
    expect(slugMadeFrom("mai-nails-spa-2", "Mai Nails & Spa")).toBe(true);
    expect(slugMadeFrom("salon-1st-class-nails", "1st Class Nails")).toBe(true);
  });
  it("does not take a longer address for a shorter name, or one chosen in Admin", () => {
    expect(slugMadeFrom("mai-nails-spa", "Mai Nails")).toBe(false);
    expect(slugMadeFrom("maisalon", "Mai's Salon")).toBe(false);
  });
});

describe("signing up with Google", () => {
  it("makes the salon at once, with the address confirmed and no password", async () => {
    const r = await signUpWithGoogle({ email: "mai@example.com", name: "Mai Tran", language: "vi", now: NOW });
    expect(r).toEqual({ userId: "u1", organizationId: "org1" });
    expect(db.users[0]).toMatchObject({
      email: "mai@example.com",
      name: "Mai Tran",
      role: "admin",
      organizationId: "org1",
      passwordHash: null,
      emailVerified: NOW,
      language: "vi",
    });
    expect(db.orgs[0]).toMatchObject({ name: "", needsOnboarding: true, onboardingStep: "salon", billingStatus: "trialing" });
    expect(db.sent).toHaveLength(0);
  });

  it("confirms a sign-up waiting for its code, keeping its password", async () => {
    db.users.push({ id: "p", email: "mai@example.com", organizationId: null, role: "admin", emailVerified: null, passwordHash: "hash", name: null });
    expect(await signUpWithGoogle({ email: "mai@example.com", name: "Mai", now: NOW })).toEqual({ userId: "p", organizationId: "org1" });
    expect(db.users[0]).toMatchObject({ id: "p", organizationId: "org1", emailVerified: NOW, passwordHash: "hash", name: "Mai" });
  });

  it("replaces a login left by a deleted salon, and never touches a real one", async () => {
    db.users.push({ id: "left", email: "mai@example.com", organizationId: null, role: "member", emailVerified: NOW });
    expect(await signUpWithGoogle({ email: "mai@example.com", now: NOW })).toMatchObject({ organizationId: "org1" });
    expect(db.users.map((u) => u.id)).not.toContain("left");
    db.users = [{ id: "real", email: "lan@example.com", organizationId: "other", role: "admin", emailVerified: NOW }];
    expect(await signUpWithGoogle({ email: "lan@example.com", now: NOW })).toBeNull();
    expect(db.orgs).toHaveLength(1);
  });
});
