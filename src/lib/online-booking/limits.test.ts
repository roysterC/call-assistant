import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Tx } from "@/lib/booking-number";

const rateLimit = vi.fn();
vi.mock("@/lib/prisma", () => ({ prisma: {} }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: (...args: unknown[]) => rateLimit(...args) }));

const { MAX_UPCOMING_PER_NUMBER, newNumberLimits, onlineLimit } = await import("./limits");

const NOW = new Date("2026-11-11T10:00:00Z");
const ME = "+447700900123";
const booker = { organizationId: "org1", phone: ME, leadId: "me", network: "203.0.113.7", team: 2 };

/** The salon as the limits read it: this number's bookings to come, the last day's, and who it knows. */
function salon(s: { upcoming?: number; recent?: { phone: string; minutesAgo: number }[]; known?: string[] }) {
  return {
    $executeRaw: vi.fn(async () => 1),
    appointment: {
      count: vi.fn(async () => s.upcoming ?? 0),
      findMany: vi.fn(async () =>
        (s.recent ?? []).map((r) => ({
          createdAt: new Date(NOW.getTime() - r.minutesAgo * 60_000),
          lead: { phone: r.phone },
        }))
      ),
    },
    lead: {
      findMany: vi.fn(async (q: { where: { phone: { in: string[] } } }) =>
        (s.known ?? []).filter((p) => q.where.phone.in.includes(p)).map((phone) => ({ phone }))
      ),
    },
  } as unknown as Tx;
}

const strangers = (n: number, minutesAgo: number) =>
  Array.from({ length: n }, (_, i) => ({ phone: `+4477009${String(10000 + i)}`, minutesAgo }));

beforeEach(() => rateLimit.mockReset().mockReturnValue({ allowed: true }));

describe("onlineLimit", () => {
  const { hour, day } = newNumberLimits(booker.team);

  it("lets an ordinary booking through", async () => {
    expect(await onlineLimit(salon({ recent: strangers(hour - 1, 5) }), booker, NOW)).toBeNull();
  });

  it("stops a number with enough still to come, whoever's it is", async () => {
    const full = { upcoming: MAX_UPCOMING_PER_NUMBER };
    expect(await onlineLimit(salon(full), booker, NOW)).toBe("number");
    expect(await onlineLimit(salon({ ...full, known: [ME] }), booker, NOW)).toBe("number");
    expect(await onlineLimit(salon({ upcoming: MAX_UPCOMING_PER_NUMBER - 1 }), booker, NOW)).toBeNull();
  });

  it("stops numbers the salon has never seen after so many an hour, and a day", async () => {
    expect(await onlineLimit(salon({ recent: strangers(hour, 30) }), booker, NOW)).toBe("salon");
    expect(await onlineLimit(salon({ recent: strangers(hour, 90) }), booker, NOW)).toBeNull();
    expect(await onlineLimit(salon({ recent: strangers(day, 90) }), booker, NOW)).toBe("salon");
  });

  it("still takes a client the salon knows, and does not count them", async () => {
    const recent = strangers(hour, 30);
    expect(await onlineLimit(salon({ recent, known: [ME] }), booker, NOW)).toBeNull();
    expect(await onlineLimit(salon({ recent, known: [recent[0].phone] }), booker, NOW)).toBeNull();
  });

  it("counts the website chat's bookings, and those on the same card under another number", async () => {
    const tx = salon({});
    await onlineLimit(tx, booker, NOW);
    const chat = { source: "voice", notes: { contains: "Booked by website chat message." } };
    const asked = vi.mocked(tx.appointment.count).mock.calls[0][0]!.where;
    expect(asked).toMatchObject({ OR: [{ source: "website" }, chat], lead: { OR: [{ phone: ME }, { id: "me" }] } });
    expect(vi.mocked(tx.appointment.findMany).mock.calls[0][0]!.where).toMatchObject({ OR: [{ source: "website" }, chat] });
  });

  it("knows a number typed online only once a visit is marked done, not when its time has passed", async () => {
    const tx = salon({});
    await onlineLimit(tx, booker, NOW);
    expect(vi.mocked(tx.lead.findMany).mock.calls[0][0]!.where!.OR).toEqual([
      { source: { not: "website" } },
      { appointments: { some: { status: "completed" } } },
    ]);
  });

  it("limits what one connection books, without using up a place on a refusal", async () => {
    rateLimit.mockReturnValue({ allowed: false });
    expect(await onlineLimit(salon({}), booker, NOW)).toBe("network");
    expect(rateLimit).toHaveBeenCalledWith("book-made", "org1:203.0.113.7", expect.anything());
    // Nothing known about where from: the salon's own limit still holds.
    expect(await onlineLimit(salon({}), { ...booker, network: null }, NOW)).toBeNull();
    rateLimit.mockClear();
    await onlineLimit(salon({ recent: strangers(hour, 5) }), booker, NOW);
    expect(rateLimit).not.toHaveBeenCalled();
  });

  it("allows more for a bigger team, and never less than a small salon needs", () => {
    expect(newNumberLimits(1)).toEqual({ hour: 10, day: 25 });
    expect(newNumberLimits(6)).toEqual({ hour: 30, day: 72 });
  });
});
