import { describe, expect, it } from "vitest";
import { freeStarts } from "./pick-time-dialog";
import type { CalendarAppointment } from "./day-grid";

const booking = (stylistName: string, startsAt: string, endsAt: string, status = "confirmed") =>
  ({ id: startsAt, stylistName, startsAt, endsAt, status }) as unknown as CalendarAppointment;

describe("freeStarts", () => {
  const hours = { openMin: 9 * 60, closeMin: 11 * 60 };
  const base = { date: "2026-12-18", hours, timeZone: "UTC", notBefore: null };

  it("offers every quarter hour that leaves room before closing", () => {
    const times = freeStarts({ ...base, stylist: "Roy", appointments: [] });
    expect(times[0]).toBe(540);
    expect(times.at(-1)).toBe(645);
    expect(times).toHaveLength(8);
  });

  it("leaves out that person's booked time, and no one else's", () => {
    const appointments = [
      booking("Roy", "2026-12-18T09:30:00Z", "2026-12-18T10:15:00Z"),
      booking("Jane", "2026-12-18T09:00:00Z", "2026-12-18T11:00:00Z"),
      booking("Roy", "2026-12-18T10:30:00Z", "2026-12-18T10:45:00Z", "cancelled"),
      booking("Roy", "2026-12-19T09:00:00Z", "2026-12-19T11:00:00Z"),
    ];
    const times = freeStarts({ ...base, stylist: "roy", appointments });
    expect(times).toEqual([540, 555, 615, 630, 645]);
  });

  it("leaves out time already gone today", () => {
    expect(freeStarts({ ...base, stylist: "Roy", appointments: [], notBefore: 600 })[0]).toBe(600);
  });

  it("only offers starts with room for the whole booking", () => {
    const appointments = [booking("Roy", "2026-12-18T09:30:00Z", "2026-12-18T10:15:00Z")];
    const times = freeStarts({ ...base, stylist: "Roy", appointments, minutes: 30 });
    // 9:00 ends as the 9:30 booking starts; 9:15 would run into it; 10:30 ends at closing.
    expect(times).toEqual([540, 615, 630]);
  });
});
