"use client";

import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { ChevronRight, Plus, Trash2, CircleAlert } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Stylist, SalonService } from "@/lib/salon-config";
import { avatarColorFor, initialsFor } from "@/lib/channels";
import { openWeekdays, type DayHours } from "@/lib/business-hours";
import { ServicePicker } from "@/components/settings/service-picker";
import { apiFetch } from "@/lib/api-fetch";
import { useDialogs } from "@/components/providers/dialogs-provider";

/**
 * The team, and what makes each of them bookable.
 *
 * Like the price list: each person is one row saying what matters at a
 * glance (their days, how many treatments, whether they take bookings), and
 * opens in a drawer (a sheet from the bottom on a phone) with everything
 * about them. `readOnly` (a team member): the drawers open to be read, with
 * nothing in them that changes anything.
 *
 * On a Google Calendar diary, someone without a calendar id is listed but
 * cannot be booked: the agent knows the name but has no diary to check. That
 * is normal during setup, so the row says so plainly rather than as an error.
 */

const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

/** The "Signs in as" choice that goes to inviting someone, not a login. */
const INVITE = "__invite__";

/** A drawer down the right on a wide screen, a sheet from the bottom on a phone (as the price list's). */
const DRAWER = "md:m-0 md:ml-auto md:h-dvh md:max-h-dvh md:w-[460px] md:max-w-none md:rounded-none";
const label = "text-xs font-semibold text-muted-foreground";
const box =
  "h-11 w-full min-w-0 rounded-[10px] border-[1.5px] border-tea-green-600 bg-card px-2.5 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:h-10 md:text-sm";

/** The app's switch, a 44px tap on a phone. */
function Switch({ on, onFlip, labelledBy }: { on: boolean; onFlip: (on: boolean) => void; labelledBy: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      onClick={() => onFlip(!on)}
      className="group flex shrink-0 items-center rounded-full focus-visible:outline-none phone:h-11 phone:w-[54px] phone:justify-center"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative h-7 w-12 rounded-full ring-1 ring-inset transition-colors group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-disabled:opacity-60",
          on ? "bg-primary ring-primary" : "bg-muted ring-muted-foreground"
        )}
      >
        <span className={cn("absolute top-[3px] left-[3px] h-[22px] w-[22px] rounded-full shadow-sm transition-[transform,background-color]", on ? "translate-x-5 bg-white" : "bg-muted-foreground")} />
      </span>
    </button>
  );
}

export function StylistsEditor({
  value,
  services,
  businessHours,
  usesGoogle = false,
  readOnly = false,
  updateTeam,
  logins,
  onInvite,
  onChange,
  keptNote,
}: {
  value: Stylist[];
  services: SalonService[];
  businessHours: DayHours[];
  /**
   * The salon's diary is Google Calendar, so each person needs a calendar to
   * be bookable. On the salon's own diary (the default) nobody does, and the
   * field is not shown.
   */
  usesGoogle?: boolean;
  /** A team member: read, not changed. */
  readOnly?: boolean;
  /**
   * A change made to the team as it is when it runs. Given, removing
   * someone offers Undo: it puts back that one person into the team as it
   * is by then.
   */
  updateTeam?: (change: (now: Stylist[]) => Stylist[]) => void;
  /**
   * The salon's logins, for "Signs in as" (the owner, in Settings). Not
   * given, the choice is not shown.
   */
  logins?: Array<{ id: string; label: string }> | null;
  /** Where "Invite them to sign in" goes: the logins card. */
  onInvite?: () => void;
  onChange: (next: Stylist[]) => void;
  /** Under a drawer's Done: when what is typed is kept (default: the page's Save). */
  keptNote?: string;
}) {
  const { t } = useT();
  const { notify } = useDialogs();

  // Nobody works a day the salon is shut. With hours unconfigured every day
  // stays selectable: the alternative is an editor that silently refuses
  // every button before opening hours have been filled in.
  const openDays = openWeekdays(businessHours);
  const constrained = openDays.length > 0;
  const isOpen = (day: number) => !constrained || openDays.includes(day);
  const dayShort = (day: number) => t(`dayShort.${day}` as MessageKey);

  // The person open in the drawer, by place in the list.
  const [open, setOpen] = useState<number | null>(null);

  // Removing someone with bookings still to come asks first. The bookings are
  // not deleted: they stay in the diary under the name, in a column of their
  // own, and come back under them if the same name is added again.
  const [confirmRemove, setConfirmRemove] = useState<{ index: number; upcoming: number } | null>(null);
  const [checking, setChecking] = useState<number | null>(null);

  /** Off the team, with a moment to put them back where they were. */
  function remove(index: number) {
    const gone = value[index];
    onChange(value.filter((_, j) => j !== index));
    setConfirmRemove(null);
    setOpen(null);
    if (updateTeam && (gone.name.trim() || gone.id)) {
      notify(t("sty.removed", { name: gone.name || t("sty.newPerson") }), "success", {
        label: t("menu.undo"),
        onClick: () =>
          updateTeam((now) => {
            if (now.includes(gone) || (gone.id && now.some((s) => s.id === gone.id))) return now;
            const next = [...now];
            next.splice(Math.min(index, next.length), 0, gone);
            return next;
          }),
      });
    }
  }

  async function askToRemove(index: number) {
    const name = value[index].name.trim();
    const id = value[index].id;
    if (!name && !id) return remove(index);
    setChecking(index);
    try {
      // By their id when they have one: their bookings even under a name changed here but not saved yet.
      const who = id ? `technician=${encodeURIComponent(id)}` : `stylist=${encodeURIComponent(name)}`;
      const res = await apiFetch(`/api/appointments?status=booked&scope=upcoming&${who}`);
      const upcoming = res.ok ? ((await res.json()).appointments ?? []).length : 0;
      if (upcoming === 0) remove(index);
      else setConfirmRemove({ index, upcoming });
    } catch {
      // Could not check: ask anyway rather than remove without warning.
      setConfirmRemove({ index, upcoming: -1 });
    } finally {
      setChecking(null);
    }
  }

  function update(index: number, patch: Partial<Stylist>) {
    const next = [...value];
    next[index] = { ...next[index], ...patch };
    onChange(next);
  }

  function toggleDay(index: number, day: number) {
    if (!isOpen(day)) return;
    const current = value[index].workingDays ?? [];
    const next = current.includes(day) ? current.filter((d) => d !== day) : [...current, day].sort();
    update(index, { workingDays: next });
  }

  function add() {
    onChange([...value, { name: "", role: "", googleCalendarId: "", workingDays: [], services: [] }]);
    setOpen(value.length);
  }

  /** Closed with no name typed: someone just added goes again. */
  function close() {
    if (open !== null && value[open] && !value[open].name.trim() && !value[open].id) {
      onChange(value.filter((_, j) => j !== open));
    }
    setConfirmRemove(null);
    setOpen(null);
  }

  /** "Mon–Fri" style: the days they work (any open day when none are ticked). */
  function daysText(s: Stylist): string {
    const days = (s.workingDays ?? []).filter(isOpen);
    if (days.length === 0) return t("sty.anyOpenDay");
    return DAY_ORDER.filter((d) => days.includes(d)).map(dayShort).join(" ");
  }

  /** What the row says under the name. */
  function summary(s: Stylist): { text: string; warn: boolean } {
    if (s.takesBookings === false) return { text: t("sty.notBooked"), warn: false };
    if (usesGoogle && !s.googleCalendarId) return { text: t("sty.noCalendar"), warn: true };
    const known = new Set(services.map((x) => x.name));
    const n = (s.services ?? []).filter((x) => known.has(x)).length;
    const what = n === 0 ? t("sty.everything") : t("sty.treatmentsN", { n });
    return { text: `${daysText(s)} · ${what}`, warn: false };
  }

  const person = open !== null ? value[open] ?? null : null;

  return (
    <div className="space-y-3">
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("sty.empty")}</p>
      ) : (
        <ul className="overflow-hidden rounded-2xl border border-border bg-card">
          {value.map((s, i) => {
            const sum = summary(s);
            const name = s.name || t("sty.newPerson");
            return (
              <li key={i} className="border-b border-tea-green-900 last:border-b-0">
                <button
                  type="button"
                  onClick={() => setOpen(i)}
                  aria-label={t(readOnly ? "sty.view" : "sty.edit", { name })}
                  className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <span
                    className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[13px] font-bold", avatarColorFor(s.id ?? `new-${i}`))}
                    aria-hidden="true"
                  >
                    {initialsFor(s.name || null, "?")}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm font-semibold", !s.name && "text-muted-foreground")}>
                      {name}
                      {s.role && <span className="font-normal text-muted-foreground"> · {s.role}</span>}
                    </span>
                    <span className={cn("flex items-center gap-1 truncate text-xs", sum.warn ? "font-semibold text-red-800" : "text-muted-foreground")}>
                      {sum.warn && <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                      {sum.text}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center text-[13px] font-semibold text-tea-green-200">
                    {readOnly ? t("menu.view") : t("menu.edit")}
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {!readOnly && (
        <Button type="button" variant="outline" className="h-11 md:h-10" onClick={add}>
          <Plus aria-hidden="true" />
          {t("sty.add")}
        </Button>
      )}

      <Dialog open={person !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent className={cn("gap-0 scroll-pb-36 p-0 sm:max-w-[28rem]", PHONE_SHEET, DRAWER)}>
          {person && open !== null && (
            // min-w-0: inside the dialog's grid, so a long name truncates. A
            // team member's copy reads the same, every control in it off.
            <fieldset disabled={readOnly} className="flex min-h-full min-w-0 flex-col gap-5 px-[18px] pb-5 pt-3 md:px-6 md:pt-5">
              <div className="mx-auto h-1.5 w-10 rounded-full bg-tea-green-700 md:hidden" aria-hidden="true" />
              <DialogTitle className="truncate pr-12 font-heading text-xl font-semibold">{person.name || t("sty.newPerson")}</DialogTitle>

              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className={label}>{t("sty.nameLabel")}</span>
                  <input
                    value={person.name}
                    onChange={(e) => update(open, { name: e.target.value })}
                    placeholder={t("sty.name")}
                    autoComplete="off"
                    className={box}
                  />
                </label>
                <label className="flex flex-col gap-1.5">
                  <span className={label}>{t("sty.roleLabel")}</span>
                  <input
                    value={person.role ?? ""}
                    onChange={(e) => update(open, { role: e.target.value })}
                    placeholder={t("sty.role", { example: t("sty.roleExample") })}
                    className={box}
                  />
                </label>
              </div>

              <div className="flex items-center gap-3 rounded-[14px] bg-tea-green-900 px-3.5 py-3">
                <div className="min-w-0 flex-1">
                  <p id="takes-bookings" className="text-sm font-semibold">
                    {t("sty.takesBookings")}
                  </p>
                  <p className="text-xs text-muted-foreground">{person.takesBookings !== false ? t("sty.takesBookingsOn") : t("sty.takesBookingsOff")}</p>
                </div>
                <Switch
                  labelledBy="takes-bookings"
                  on={person.takesBookings !== false}
                  onFlip={(on) => {
                    const { takesBookings: _old, ...rest } = person;
                    void _old;
                    const next = [...value];
                    next[open] = on ? rest : { ...rest, takesBookings: false };
                    onChange(next);
                  }}
                />
              </div>

              {logins && (
                <div className="flex flex-col gap-1.5">
                  <label htmlFor="signs-in" className={label}>
                    {t("sty.signsIn")}
                  </label>
                  <select
                    id="signs-in"
                    value={person.userId ?? ""}
                    onChange={(e) => {
                      if (e.target.value === INVITE) {
                        close();
                        onInvite?.();
                        return;
                      }
                      update(open, { userId: e.target.value || null });
                    }}
                    aria-describedby="signs-in-help"
                    className={box}
                  >
                    <option value="">{t("sty.noLogin")}</option>
                    {logins.map((l) => {
                      const elsewhere = value.some((o, j) => j !== open && o.userId === l.id);
                      return (
                        <option key={l.id} value={l.id} disabled={elsewhere}>
                          {elsewhere ? t("sty.loginTaken", { login: l.label }) : l.label}
                        </option>
                      );
                    })}
                    {onInvite && <option value={INVITE}>{t("sty.invite")}</option>}
                  </select>
                  <p id="signs-in-help" className="text-xs text-muted-foreground">
                    {person.userId ? t("sty.loginHelp") : t("sty.noLoginHelp")}
                  </p>
                </div>
              )}

              {person.takesBookings !== false && usesGoogle && (
                <label className="flex flex-col gap-1.5">
                  <span className={label}>{t("sty.calendar")}</span>
                  <input
                    value={person.googleCalendarId ?? ""}
                    placeholder="…@group.calendar.google.com"
                    onChange={(e) => update(open, { googleCalendarId: e.target.value.trim() })}
                    className={cn(box, "font-mono text-xs md:text-xs")}
                  />
                  {!person.googleCalendarId && (
                    <span className="flex items-center gap-1.5 text-xs font-semibold text-red-800">
                      <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {t("sty.notBookable")}
                    </span>
                  )}
                </label>
              )}

              {person.takesBookings !== false && (
                <>
                  <div>
                    <p id="working-days" className={cn(label, "mb-2")}>
                      {t("sty.days")}
                    </p>
                    <div role="group" aria-labelledby="working-days" className="flex flex-wrap gap-1.5">
                      {DAY_ORDER.map((day) => {
                        const dayOpen = isOpen(day);
                        const on = dayOpen && (person.workingDays ?? []).includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            disabled={!dayOpen}
                            onClick={() => toggleDay(open, day)}
                            aria-pressed={on}
                            title={dayOpen ? undefined : t("sty.closedDay")}
                            className={cn(
                              "h-10 min-w-12 rounded-full border-[1.5px] px-3 text-[13px] font-semibold transition-colors phone:h-11",
                              !dayOpen
                                ? "cursor-not-allowed border-dashed border-border text-muted-foreground line-through"
                                : on
                                  ? "border-foreground bg-foreground text-background"
                                  : "border-tea-green-700 bg-card hover:bg-tea-green-900"
                            )}
                          >
                            {dayShort(day)}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {(person.workingDays ?? []).filter(isOpen).length === 0 ? t("sty.anyDay") : constrained ? t("sty.struck") : ""}
                    </p>
                  </div>

                  {services.length > 0 && (
                    <div>
                      <p className={cn(label, "mb-1")}>{t("sty.services")}</p>
                      <ServicePicker
                        stylistName={person.name}
                        services={services}
                        value={person.services ?? []}
                        onChange={(next) => update(open, { services: next })}
                      />
                    </div>
                  )}
                </>
              )}

              {confirmRemove?.index === open && (
                <div role="alert" className="flex flex-col gap-2 rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-900">
                  <p className="flex items-start gap-2">
                    <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {confirmRemove.upcoming === 1
                        ? t("sty.upcomingOne", { name: person.name })
                        : confirmRemove.upcoming > 1
                          ? t("sty.upcomingMany", { name: person.name, n: confirmRemove.upcoming >= 200 ? "200+" : confirmRemove.upcoming })
                          : t("sty.cantCheck", { name: person.name })}{" "}
                      {t("sty.stay", { name: person.name })}
                    </span>
                  </p>
                  <div className="flex gap-2">
                    <Button type="button" variant="outline" className="phone:h-11" onClick={() => remove(open)}>
                      {t("sty.removeAnyway")}
                    </Button>
                    <Button type="button" variant="ghost" className="phone:h-11" onClick={() => setConfirmRemove(null)}>
                      {t("sty.keep")}
                    </Button>
                  </div>
                </div>
              )}

              {/* Done kept in sight at the bottom, however long the drawer. */}
              <div className="sticky -bottom-5 z-10 -mx-[18px] -mb-5 mt-auto flex flex-col gap-1 bg-popover px-[18px] pb-5 pt-2 md:-mx-6 md:px-6">
                {readOnly ? (
                  <p className="text-center text-xs text-muted-foreground">{t("settings.ownerOnly")}</p>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={close}
                      className="h-[52px] rounded-[14px] bg-primary text-base font-semibold text-primary-foreground md:h-11 md:text-[0.95rem]"
                    >
                      {t("svc.done")}
                    </button>
                    <p className="text-center text-xs text-muted-foreground">{keptNote ?? t("menu.saveAfter")}</p>
                    <button
                      type="button"
                      onClick={() => void askToRemove(open)}
                      disabled={checking === open}
                      className="flex h-11 items-center justify-center gap-1.5 text-sm font-semibold text-red-700 disabled:opacity-60"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      {t("sty.remove", { name: person.name || t("sty.stylist") })}
                    </button>
                  </>
                )}
              </div>
            </fieldset>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
