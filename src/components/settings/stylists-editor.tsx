"use client";

import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { Check, ChevronRight, Copy, Plus, Trash2, CircleAlert } from "lucide-react";
import { FACE_POSITION } from "@/lib/photos/shape";
import { cn } from "@/lib/utils";
import { doesEverything, type Stylist, type SalonService } from "@/lib/salon-config";
import { avatarColorFor, initialsFor } from "@/lib/channels";
import { openWeekdays, type DayHours } from "@/lib/business-hours";
import { ServicePicker } from "@/components/settings/service-picker";
import { DAY_ORDER, HoursPicker } from "@/components/settings/hours-picker";
import { apiFetch } from "@/lib/api-fetch";
import { useDialogs } from "@/components/providers/dialogs-provider";
import type { MemberAccess } from "@/lib/member-access";
import { BioField, teamPhotoOf, usePersonPhoto, type SitePhotosStore } from "@/components/settings/site-photos";

/**
 * The team, and everything about each person.
 *
 * The list says what matters at a glance: who they are, when they work and
 * for what, and whether they're an Owner or Staff and signed in. Each person
 * opens in one short column (a popup in the middle of a wide screen, a sheet
 * from the bottom on a phone): their photo, name and job title at the top,
 * then Contact & sign-in, Bookings and On your website. Working hours and
 * services are a line each there ("Tue–Sat · salon's hours", "6 of 11
 * services") that opens a popup of its own (hours-picker.tsx,
 * service-picker.tsx), so the window stays short.
 *
 * Their photo is their picture here and on the website (`photos`, saved as it
 * uploads); everything else rides on the team list and saves with Settings.
 * `readOnly` (a member of staff): it opens to be read, except their own
 * (`selfId`), which they can change, all but their access and email, and
 * save from the window itself (`onSaveSelf`).
 *
 * Everyone added has an email, and saving the team emails them a link to make
 * their own login (src/lib/team-access.ts); the window shows where that has
 * got to (`access`), and can send it again or give a link to pass on.
 *
 * On a Google Calendar diary, someone without a calendar id is listed but
 * cannot be booked: the agent knows the name but has no diary to check. That
 * is normal during setup, so the row says so plainly rather than as an error.
 */

/**
 * Someone's picture: their website photo (src/lib/photos), cropped to a
 * circle a little above the middle, where a face usually is; without one,
 * their initials on a colour of their own.
 */
function Avatar({ person, colourKey, photos, size }: { person: Stylist; colourKey: string; photos?: SitePhotosStore | null; size: "row" | "big" }) {
  const photo = teamPhotoOf(photos, person.id);
  const box = size === "row" ? "h-10 w-10 text-sm" : "size-24 text-3xl";
  if (photo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={photo.src}
        srcSet={photo.srcSet}
        sizes={size === "row" ? "40px" : "96px"}
        alt=""
        aria-hidden="true"
        className={cn("shrink-0 rounded-full bg-muted object-cover", FACE_POSITION, box)}
      />
    );
  }
  return (
    <span className={cn("flex shrink-0 items-center justify-center rounded-full font-bold", box, avatarColorFor(colourKey))} aria-hidden="true">
      {initialsFor(person.name || null, "?")}
    </span>
  );
}

const label = "text-xs font-semibold text-muted-foreground";
const box =
  "h-11 w-full min-w-0 rounded-[10px] border-[1.5px] border-tea-green-600 bg-card px-2.5 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-70 md:h-10 md:text-sm";
const heading = "font-heading text-[0.95rem] font-semibold";

/** The app's switch, a 44px tap on a phone. */
function Switch({ on, onFlip, labelledBy, disabled }: { on: boolean; onFlip: (on: boolean) => void; labelledBy: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={() => onFlip(!on)}
      className="group flex h-11 w-[54px] shrink-0 items-center justify-center rounded-full focus-visible:outline-none disabled:cursor-not-allowed"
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

/** A line in the Bookings list that opens a popup: what it is, what it's set to, and a chevron. */
function OpenRow({ title, value, warn, onOpen, disabled }: { title: string; value: string; warn?: boolean; onOpen: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={disabled}
      className="flex min-h-[60px] w-full items-center gap-3 border-t border-tea-green-900 px-4 py-2.5 text-left transition-colors hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:hover:bg-transparent"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{title}</span>
        <span className={cn("flex items-center gap-1 text-[13px]", warn ? "font-semibold text-red-800" : "text-muted-foreground")}>
          {warn && <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          {value}
        </span>
      </span>
      {!disabled && <ChevronRight className="h-[18px] w-[18px] shrink-0 text-tea-green-200" aria-hidden="true" />}
    </button>
  );
}

/** The photo at the top of the window: changeable where there's a photo store, else just their picture. */
function HeaderPhoto({ store, person, colourKey, children }: { store: SitePhotosStore | null; person: Stylist; colourKey: string; children: (picture: React.ReactNode, notes: React.ReactNode) => React.ReactNode }) {
  const fallback = <Avatar person={person} colourKey={colourKey} size="big" />;
  if (!store) return <>{children(<div className="flex w-24 shrink-0 justify-center">{fallback}</div>, null)}</>;
  return <WithPhoto store={store} person={person} fallback={fallback}>{children}</WithPhoto>;
}
function WithPhoto({ store, person, fallback, children }: { store: SitePhotosStore; person: Stylist; fallback: React.ReactNode; children: (picture: React.ReactNode, notes: React.ReactNode) => React.ReactNode }) {
  const { picture, notes } = usePersonPhoto(store, person, fallback);
  return <>{children(picture, notes)}</>;
}

export function StylistsEditor({
  value,
  services,
  businessHours,
  usesGoogle = false,
  readOnly = false,
  updateTeam,
  access,
  onInviteAgain,
  onChange,
  keptNote,
  photos,
  selfId,
  onSaveSelf,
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
  /** A member of staff: read, not changed (but for their own, `selfId`). */
  readOnly?: boolean;
  /**
   * A change made to the team as it is when it runs. Given, removing
   * someone offers Undo: it puts back that one person into the team as it
   * is by then.
   */
  updateTeam?: (change: (now: Stylist[]) => Stylist[]) => void;
  /**
   * Each saved person's sign-in, by id (the owner, in Settings). Not given,
   * nothing about signing in is shown, and no email is asked for.
   */
  access?: Record<string, MemberAccess> | null;
  /** Send their invitation again ("email"), or make a link to pass on ("link"): the link, or null when it went by email, or false when it failed. */
  onInviteAgain?: (id: string, delivery: "email" | "link") => Promise<string | null | false>;
  onChange: (next: Stylist[]) => void;
  /** Under the window's Done: when what is typed is kept (default: the page's Save). */
  keptNote?: string;
  /** The salon's website photos: each person's photo, their picture here and on the website. */
  photos?: SitePhotosStore | null;
  /** A member of staff's own place on the team: theirs to change, though the rest is read only. */
  selfId?: string | null;
  /** Their own details saved, from the window (a member of staff has no save bar): true when saved. */
  onSaveSelf?: (person: Stylist) => Promise<boolean>;
}) {
  const { t, locale } = useT();
  const { notify } = useDialogs();
  // A link made for someone, shown in their window to copy.
  const [link, setLink] = useState<{ id: string; url: string; copied: boolean } | null>(null);
  const [sending, setSending] = useState(false);
  // Done pressed on someone new without an email: said under the field.
  const [emailError, setEmailError] = useState(false);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [servicesOpen, setServicesOpen] = useState(false);
  // A member of staff changing their own details: a copy, saved from the window.
  const [mine, setMine] = useState<Stylist | null>(null);
  const [savingMine, setSavingMine] = useState(false);

  const openDays = openWeekdays(businessHours);
  const constrained = openDays.length > 0;
  const isOpen = (day: number) => !constrained || openDays.includes(day);
  const dayShort = (day: number) => t(`dayShort.${day}` as MessageKey);

  // The person open in the window, by place in the list.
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

  const ownWindow = open !== null && readOnly && Boolean(selfId) && value[open]?.id === selfId;

  function update(index: number, patch: Partial<Stylist>) {
    if (ownWindow) return setMine((m) => (m ? { ...m, ...patch } : m));
    const next = [...value];
    next[index] = { ...next[index], ...patch };
    onChange(next);
  }

  function add() {
    onChange([...value, { name: "", role: "", googleCalendarId: "", workingDays: [], services: [], doesAllServices: true, serviceIds: [], access: "staff" }]);
    setOpen(value.length);
  }

  function openPerson(i: number) {
    setMine(readOnly && selfId && value[i]?.id === selfId ? { ...value[i] } : null);
    setOpen(i);
  }

  /** Closed with no name typed: someone just added goes again. */
  function close() {
    if (open !== null && value[open] && !value[open].name.trim() && !value[open].id) {
      onChange(value.filter((_, j) => j !== open));
    }
    setConfirmRemove(null);
    setLink(null);
    setEmailError(false);
    setMine(null);
    setOpen(null);
  }

  /** Done: someone new needs an email first, for their login. Their own, saved now. */
  async function done() {
    if (ownWindow && mine) {
      if (!mine.name.trim() || !onSaveSelf) return;
      setSavingMine(true);
      const ok = await onSaveSelf(mine);
      setSavingMine(false);
      if (ok) close();
      return;
    }
    const p = open !== null ? value[open] : null;
    if (access && p && !p.id && !p.userId && p.name.trim() && !(p.email ?? "").trim()) {
      setEmailError(true);
      document.getElementById("member-email")?.focus();
      return;
    }
    close();
  }

  /** Their invitation again, by email or as a link to copy. */
  async function again(id: string, delivery: "email" | "link") {
    if (!onInviteAgain || sending) return;
    setSending(true);
    const got = await onInviteAgain(id, delivery);
    setSending(false);
    if (typeof got === "string") setLink({ id, url: got, copied: false });
  }

  /** "Tue–Sat" style for a run of days, else "Tue, Wed, Fri". */
  function daysText(s: Stylist): string {
    const days = (s.workingDays ?? []).filter(isOpen);
    if (days.length === 0) return t("sty.anyOpenDay");
    const ordered = DAY_ORDER.filter((d) => days.includes(d));
    const at = ordered.map((d) => DAY_ORDER.indexOf(d));
    const run = ordered.length >= 3 && at.every((x, i) => i === 0 || x === at[i - 1] + 1);
    return run ? `${dayShort(ordered[0])}–${dayShort(ordered[ordered.length - 1])}` : ordered.map(dayShort).join(", ");
  }

  /** The Working hours line: their days, and whose hours. */
  function hoursText(s: Stylist): string {
    return `${daysText(s)} · ${s.ownHours ? t("sty.hours.ownShort") : t("sty.hours.salonShort")}`;
  }

  /** The Services line, and whether it's a problem (nothing ticked). */
  function servicesText(s: Stylist): { text: string; warn: boolean } {
    if (doesEverything(s)) return { text: t("pick.all"), warn: false };
    const known = new Set(services.map((x) => x.id));
    const n = (s.serviceIds ?? []).filter((x) => known.has(x)).length;
    if (n === 0) return { text: t("sty.nothingBookable"), warn: true };
    return { text: t("pick.someOf", { n, total: services.filter((x) => x.id).length }), warn: false };
  }

  /** What the row says under "Works". */
  function works(s: Stylist): { days: string; what: string; warn: boolean } | null {
    if (s.takesBookings === false) return null;
    if (usesGoogle && !s.googleCalendarId) return { days: daysText(s), what: t("sty.noCalendar"), warn: true };
    const sv = servicesText(s);
    return { days: s.ownHours ? `${daysText(s)} · ${t("sty.hours.ownShort")}` : daysText(s), what: sv.text, warn: sv.warn };
  }

  /** The row's word on their sign-in. */
  function signIn(s: Stylist): string | null {
    if (!access) return null;
    if (!s.id) return s.email?.trim() ? t("sty.access.onSave") : null;
    const a = access[s.id];
    if (!a) return null;
    if (a.state === "signedIn") return t("sty.access.signedInShort");
    if (a.state === "invited") return t("sty.access.invitedOn", { date: new Date(a.sentAt).toLocaleDateString(locale, { day: "numeric", month: "short" }) });
    if (a.state === "expired") return t("sty.access.expiredShort");
    return t("sty.access.noLoginShort");
  }

  /** Under their email: where their login has got to. */
  function memberHelp(p: Stylist): string {
    const typed = (p.email ?? "").trim();
    const a = p.id ? access?.[p.id] : undefined;
    if (a?.state === "signedIn") return t("sty.access.signsIn");
    if (!typed) return p.id ? t("sty.access.addEmail") : t("sty.access.newHelp");
    if (!a) return t("sty.access.newHelp");
    // Changed here, not saved yet: the invitation follows the new address on Save.
    if ((a.state === "invited" || a.state === "expired") && a.email !== typed.toLowerCase()) return t("sty.access.newAddress");
    if (a.state === "invited") {
      const when = new Date(a.sentAt).toLocaleDateString(locale, { day: "numeric", month: "short" });
      return t("sty.access.invited", { date: when });
    }
    if (a.state === "expired") return t("sty.access.expired");
    return t("sty.access.notSent");
  }

  const listed = open !== null ? value[open] ?? null : null;
  const person = ownWindow ? mine : listed;
  // Read only: a member of staff looking at someone else.
  const locked = readOnly && !ownWindow;
  const first = (p: Stylist) => p.name.trim().split(/\s+/)[0] || t("sty.newPerson");
  const AccessChip = ({ s }: { s: Stylist }) => (
    <span className={cn("inline-flex h-[22px] items-center rounded-full px-2 text-[11.5px] font-semibold", s.access === "owner" ? "bg-foreground text-background" : "bg-tea-green-900 text-foreground")}>
      {s.access === "owner" ? t("sty.access.ownerWord") : t("sty.access.staffWord")}
    </span>
  );

  return (
    <div className="space-y-3">
      {value.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("sty.empty")}</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <div className="hidden grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_11rem_4.5rem] gap-4 border-b border-border bg-tea-green-900 px-4 py-2.5 text-xs font-semibold text-muted-foreground md:grid" aria-hidden="true">
            <span>{t("sty.col.person")}</span>
            <span>{t("sty.col.works")}</span>
            <span>{access ? t("sty.col.access") : ""}</span>
            <span />
          </div>
          <ul>
            {value.map((s, i) => {
              const w = works(s);
              const name = s.name || t("sty.newPerson");
              const si = signIn(s);
              return (
                <li key={i} className="border-b border-tea-green-900 last:border-b-0">
                  <button
                    type="button"
                    onClick={() => openPerson(i)}
                    aria-label={t(readOnly && s.id !== selfId ? "sty.view" : "sty.edit", { name })}
                    className="flex min-h-[72px] w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:grid md:grid-cols-[minmax(0,1.4fr)_minmax(0,1.6fr)_11rem_4.5rem] md:gap-4"
                  >
                    <span className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar person={s} colourKey={s.id ?? `new-${i}`} photos={photos} size="row" />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5">
                          <span className={cn("truncate text-sm font-semibold", !s.name && "text-muted-foreground")}>{name}</span>
                          {access && <span className="md:hidden"><AccessChip s={s} /></span>}
                        </span>
                        {s.role && <span className="block truncate text-[13px] text-muted-foreground">{s.role}</span>}
                        {/* On a phone, when and what (and sign-in) under the name. */}
                        <span className={cn("block truncate text-xs md:hidden", w?.warn ? "font-semibold text-red-800" : "text-muted-foreground")}>
                          {w ? `${w.days} · ${w.what}` : t("sty.notBooked")}
                          {si && s.access !== undefined && ` · ${si}`}
                        </span>
                      </span>
                    </span>
                    <span className="hidden min-w-0 text-[13px] md:block">
                      {w ? (
                        <>
                          <span className="block truncate">{w.days}</span>
                          <span className={cn("flex items-center gap-1 truncate", w.warn ? "font-semibold text-red-800" : "text-muted-foreground")}>
                            {w.warn && <CircleAlert className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                            {w.what}
                          </span>
                        </>
                      ) : (
                        <span className="text-muted-foreground">{t("sty.notBooked")}</span>
                      )}
                    </span>
                    <span className="hidden flex-col items-start gap-0.5 md:flex">
                      {access && <AccessChip s={s} />}
                      {si && <span className="text-xs text-muted-foreground">{si}</span>}
                    </span>
                    <span className="flex shrink-0 items-center justify-end text-[13px] font-semibold text-tea-green-200">
                      <span className="hidden md:inline">{readOnly && s.id !== selfId ? t("menu.view") : t("menu.edit")}</span>
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!readOnly && (
        <Button type="button" variant="outline" className="h-11 md:h-10" onClick={add}>
          <Plus aria-hidden="true" />
          {t("sty.add")}
        </Button>
      )}

      <Dialog open={person !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent className={cn("gap-0 scroll-pb-36 p-0 sm:max-w-[40rem]", PHONE_SHEET)}>
          {person && open !== null && (
            // min-w-0: inside the dialog's grid, so a long name truncates.
            <fieldset disabled={locked} className="flex min-h-full min-w-0 flex-col">
              <div className="mx-auto mt-3 h-1.5 w-10 rounded-full bg-tea-green-700 md:hidden" aria-hidden="true" />
              <HeaderPhoto store={locked ? null : (photos ?? null)} person={person} colourKey={person.id ?? `new-${open}`}>
                {(picture, notes) => (
                  <div className="flex flex-col gap-3 px-5 pt-4 pb-5 md:px-8 md:pt-6">
                    <DialogTitle className="sr-only">{person.name || t("sty.newPerson")}</DialogTitle>
                    <div className="flex items-center gap-4 pr-10 md:gap-5">
                      {picture}
                      <div className="flex min-w-0 flex-1 flex-col gap-3">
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
                    </div>
                    {notes}
                  </div>
                )}
              </HeaderPhoto>

              {/* Contact & sign-in */}
              <section className="flex flex-col gap-3.5 border-t px-5 py-5 md:px-8">
                <h3 className={heading}>{t("sty.sec.contact")}</h3>
                <div className="grid gap-3.5 sm:grid-cols-2">
                  {(access || ownWindow) && (
                    <label className="flex flex-col gap-1.5">
                      <span className={label}>{t("sty.emailLabel")}</span>
                      <input
                        id="member-email"
                        type="email"
                        inputMode="email"
                        autoCapitalize="none"
                        spellCheck={false}
                        value={person.email ?? ""}
                        disabled={ownWindow}
                        onChange={(e) => {
                          setEmailError(false);
                          update(open, { email: e.target.value });
                        }}
                        placeholder={t("sty.emailPlaceholder")}
                        autoComplete="off"
                        aria-invalid={emailError || undefined}
                        aria-describedby="email-help"
                        className={cn(box, emailError && "border-destructive")}
                      />
                      <span id="email-help" role={emailError ? "alert" : undefined} className={cn("text-xs", emailError ? "font-semibold text-destructive" : "text-muted-foreground")}>
                        {emailError ? t("sty.access.needEmail", { name: person.name }) : ownWindow ? t("sty.access.ownEmail") : memberHelp(person)}
                        {!emailError && access && person.id && access[person.id] && access[person.id].state !== "signedIn" && (person.email ?? "").trim() && (
                          <>
                            {" "}
                            <button type="button" disabled={sending} onClick={() => void again(person.id!, "email")} className="font-semibold text-tea-green-200 underline underline-offset-2 hover:text-foreground">
                              {access[person.id].state === "none" ? t("sty.access.send") : t("sty.access.sendAgain")}
                            </button>
                            {" · "}
                            <button type="button" disabled={sending} onClick={() => void again(person.id!, "link")} className="font-semibold text-tea-green-200 underline underline-offset-2 hover:text-foreground">
                              {t("sty.access.copyLink")}
                            </button>
                          </>
                        )}
                      </span>
                    </label>
                  )}
                  <label className="flex flex-col gap-1.5">
                    <span className={label}>{t("sty.mobile")}</span>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="off"
                      value={person.phone ?? ""}
                      onChange={(e) => update(open, { phone: e.target.value })}
                      placeholder={t("sty.optional")}
                      className={cn(box, "tabular-nums")}
                    />
                    <span className="text-xs text-muted-foreground">{t("sty.mobileHelp")}</span>
                  </label>
                </div>

                {link && link.id === person.id && (
                  <div className="flex flex-col gap-1.5">
                    <div className="flex gap-2">
                      <input readOnly value={link.url} onFocus={(e) => e.currentTarget.select()} aria-label={t("logins.linkLabel")} className={cn(box, "font-mono text-xs md:text-xs")} />
                      <Button
                        type="button"
                        className="h-11 shrink-0 md:h-10"
                        onClick={async () => {
                          await navigator.clipboard.writeText(link.url).catch(() => {});
                          setLink({ ...link, copied: true });
                        }}
                      >
                        {link.copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                        {t(link.copied ? "logins.copied" : "logins.copy")}
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">{t("sty.access.linkHelp", { name: person.name })}</p>
                  </div>
                )}

                {(access || ownWindow) && (
                  <div className="flex flex-col gap-2">
                    <span className={label} id="access-label">{t("sty.col.access")}</span>
                    <Segmented
                      label={t("sty.col.access")}
                      value={person.access === "owner" ? "owner" : "staff"}
                      disabled={locked || ownWindow}
                      onChange={(v) => update(open, { access: v })}
                      options={[
                        { value: "owner", label: t("sty.access.ownerWord") },
                        { value: "staff", label: t("sty.access.staffWord") },
                      ]}
                    />
                    <span className="text-xs text-muted-foreground">
                      {person.access === "owner" ? t("sty.access.ownerMeans") : t("sty.access.staffMeans")}
                      {ownWindow && ` ${t("sty.access.ownerSets")}`}
                    </span>
                  </div>
                )}
              </section>

              {/* Bookings */}
              <section className="flex flex-col gap-3.5 border-t px-5 py-5 md:px-8">
                <h3 className={heading}>{t("sty.sec.bookings")}</h3>
                <div className="overflow-hidden rounded-2xl border border-border bg-card">
                  <div className="flex min-h-[60px] items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p id="takes-bookings" className="text-sm font-semibold">
                        {t("sty.takesBookings")}
                      </p>
                      <p className="text-[13px] text-muted-foreground">
                        {person.takesBookings !== false ? t("sty.takesBookingsOn") : t("sty.takesBookingsOffShort", { name: first(person) })}
                      </p>
                    </div>
                    <Switch
                      labelledBy="takes-bookings"
                      disabled={locked}
                      on={person.takesBookings !== false}
                      onFlip={(on) => {
                        const { takesBookings: _old, ...rest } = person;
                        void _old;
                        if (ownWindow) return setMine(on ? rest : { ...rest, takesBookings: false });
                        const next = [...value];
                        next[open] = on ? rest : { ...rest, takesBookings: false };
                        onChange(next);
                      }}
                    />
                  </div>
                  {person.takesBookings !== false && (
                    <>
                      <OpenRow title={t("sty.hours.row")} value={hoursText(person)} onOpen={() => setHoursOpen(true)} disabled={locked} />
                      {services.length > 0 && (
                        <OpenRow
                          title={t("sty.services")}
                          value={servicesText(person).text}
                          warn={servicesText(person).warn}
                          onOpen={() => setServicesOpen(true)}
                          disabled={locked}
                        />
                      )}
                    </>
                  )}
                </div>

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
              </section>

              {/* On your website */}
              {(photos || ownWindow || locked) && (
                <section className="flex flex-col gap-3 border-t px-5 py-5 md:px-8">
                  <h3 className={heading}>{t("website.team.title")}</h3>
                  {person.takesBookings === false ? (
                    <p className="text-[13px] text-muted-foreground">{t("sty.web.notShown")}</p>
                  ) : locked ? (
                    <p className="text-[13px]">{person.bio || <span className="text-muted-foreground">{t("sty.web.noBio")}</span>}</p>
                  ) : (
                    <BioField person={person} onBio={(bio) => update(open, { bio })} />
                  )}
                </section>
              )}

              {confirmRemove?.index === open && (
                <div role="alert" className="mx-5 mb-4 flex flex-col gap-2 rounded-[14px] border border-red-200 bg-red-50 px-3.5 py-3 text-sm text-red-900 md:mx-8">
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

              {/* Done kept in sight at the bottom, however long it is. On a
                  wide screen one row: Remove on the left, Done on the right. */}
              <div className="sticky bottom-0 z-10 mt-auto flex flex-col gap-1 border-t bg-popover px-5 pb-5 pt-2.5 md:flex-row-reverse md:items-center md:gap-4 md:px-8 md:py-4">
                {locked ? (
                  <p className="text-center text-xs text-muted-foreground">{t("settings.ownerOnly")}</p>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void done()}
                      disabled={savingMine}
                      className="h-[52px] rounded-[14px] bg-primary text-base font-semibold text-primary-foreground disabled:opacity-60 md:h-11 md:px-7 md:text-[0.95rem]"
                    >
                      {ownWindow ? t("sty.saveMine") : t("svc.done")}
                    </button>
                    <p className="text-center text-xs text-muted-foreground md:flex-1 md:text-right">
                      {ownWindow ? t("sty.saveMineNote") : keptNote ?? t("menu.saveAfter")}
                    </p>
                    {!ownWindow && (
                      <button
                        type="button"
                        onClick={() => void askToRemove(open)}
                        disabled={checking === open}
                        className="flex h-11 items-center justify-center gap-1.5 text-sm font-semibold text-red-700 disabled:opacity-60"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        {t("sty.remove", { name: person.name || t("sty.stylist") })}
                      </button>
                    )}
                  </>
                )}
              </div>
            </fieldset>
          )}
        </DialogContent>
      </Dialog>

      {person && open !== null && (
        <>
          <HoursPicker
            open={hoursOpen}
            onOpenChange={setHoursOpen}
            name={first(person)}
            businessHours={businessHours}
            value={{ workingDays: person.workingDays ?? [], ownHours: person.ownHours }}
            onChange={(next) => {
              const { ownHours: _was, ...rest } = person;
              void _was;
              const changed = { ...rest, workingDays: next.workingDays, ...(next.ownHours ? { ownHours: next.ownHours } : {}) };
              if (ownWindow) return setMine(changed);
              const list = [...value];
              list[open] = changed;
              onChange(list);
            }}
          />
          <ServicePicker
            open={servicesOpen}
            onOpenChange={setServicesOpen}
            name={first(person)}
            services={services}
            value={{ doesAllServices: doesEverything(person), serviceIds: person.serviceIds ?? [] }}
            onChange={(next) =>
              update(open, {
                ...next,
                // Their names too, for whatever reads them before a save.
                services: next.serviceIds.map((id) => services.find((x) => x.id === id)?.name ?? "").filter(Boolean),
              })
            }
          />
        </>
      )}
    </div>
  );
}
