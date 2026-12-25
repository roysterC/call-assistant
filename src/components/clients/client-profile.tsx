"use client";

/**
 * One client, on the Clients page: beside the list on a wide screen, the
 * whole screen on a phone.
 *
 * Who they are and what their visits add up to (visits, spend, no-shows),
 * with Book, Call, Message, Email and Edit beside it as icons (along the
 * bottom on a phone, bar Edit); then the notes and what is coming up. Their
 * patch test and their history are a line each, opening in a popup, so the
 * page stays as short for a client of ten years as for a new one. The history
 * runs their bookings, the messages they left and their chats together. Their
 * name, number and email can be changed here, and the owner can delete them
 * (lib/client-delete says what goes with them).
 */

import { Fragment, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { format } from "date-fns";
import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  RotateCw,
  Trash2,
  TriangleAlert,
  Check,
  X,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { apiFetch, withAsOrg } from "@/lib/api-fetch";
import { formatMoney, formatMoneyShort } from "@/lib/money";
import { appointmentStatus, PATCH_TEST_BADGE, SMS_STATUS, STATUS_BADGE } from "@/lib/status-styles";
import { cn } from "@/lib/utils";
import { bookingHref } from "@/lib/booking-link";
import { shownFailureReason, textFailureKey } from "@/lib/text-failure";
import { useT } from "@/components/providers/language-provider";
import { useMe } from "@/components/providers/me-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { avatarColorFor, channelLabel, initialsFor } from "@/lib/channels";
import { DATE_FNS_LOCALE, INTL_LOCALE, clockTime, type Clock, type Lang, type Translate } from "@/lib/i18n";
import type { VisitSummaryJson } from "@/lib/client-summary";
import { DuplicateCheck } from "@/components/clients/duplicate-check";
import { Skeleton } from "@/components/ui/skeleton";

const STATUS_KEYS = ["booked", "completed", "cancelled", "no_show"] as const;
const OUTCOMES = ["booked", "sorted", "not_needed", "converted", "no_answer", "not_interested", "follow_up", "other"] as const;

interface ClientDetail {
  id: string;
  name: string | null;
  firstName: string | null;
  lastName: string | null;
  phone: string | null;
  email: string | null;
  notes: string | null;
  /** "YYYY-MM-DD", or null when none is on record. */
  patchTestAt: string | null;
  createdAt: string;
  contactLead: { id: string; name: string | null; phone: string | null } | null;
  dependents: { id: string; name: string | null }[];
  /** Where the card came from (phone, website, instagram…). */
  source: string | null;
  /** Made from typed details this client already has (client-identity.ts). */
  possibleDuplicateOf: { id: string; name: string | null; phone: string | null; email: string | null } | null;
}

interface Booking {
  id: string;
  bookingNumber: number | null;
  startsAt: string;
  serviceText: string;
  stylistName: string;
  status: string;
  amountMinor: number | null;
  patchTestRequired: boolean;
  confirmationSentAt: string | null;
  confirmationError: string | null;
}

interface CallbackItem {
  id: string;
  createdAt: string;
  notes: string | null;
  status: string;
  outcome: string | null;
  handledBy: string | null;
  channel: string | null;
  couldNotBook: boolean;
}

interface ChatItem {
  id: string;
  channel: string;
  lastMessageAt: string;
}

interface Profile {
  client: ClientDetail;
  appointments: Booking[];
  timeZone: string;
  summary: VisitSummaryJson;
  callbacks: CallbackItem[];
  chats: ChatItem[];
}

/** "Tue 14 Oct 2026, 2:30pm" in the salon's time zone, on the reader's clock. */
function when(iso: string, timeZone: string, lang: Lang, clock: Clock): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString(INTL_LOCALE[lang], { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone });
  const time = clockTime(d, clock, timeZone);
  return `${day}, ${clock === "12h" ? time.replace(":00", "") : time}`;
}

/** "14 Oct" (this year) or "14 Oct 2025". */
function shortDay(iso: string, timeZone: string, lang: Lang): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(INTL_LOCALE[lang], { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone });
}

/** "14 Oct": under a heading that gives the year. */
function dayMonth(iso: string, timeZone: string, lang: Lang): string {
  return new Date(iso).toLocaleDateString(INTL_LOCALE[lang], { day: "numeric", month: "short", timeZone });
}

/** "Thu 7 Jan": a booking coming up, where the year goes without saying. */
function weekdayDay(iso: string, timeZone: string, lang: Lang): string {
  return new Date(iso).toLocaleDateString(INTL_LOCALE[lang], { weekday: "short", day: "numeric", month: "short", timeZone });
}

/** "2026", in the salon's time zone. */
function yearOf(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-GB", { year: "numeric", timeZone });
}

/** A stored "YYYY-MM-DD" as "30 September 2026". */
function longDay(day: string, locale: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function chatHref(c: { channel: string; id: string }): string {
  return withAsOrg(`/conversations?c=${encodeURIComponent(c.id)}&ch=${encodeURIComponent(c.channel)}`);
}

export function ClientProfile({
  clientId,
  onClose,
  onChanged,
  onOpenClient,
  phoneOpen,
}: {
  clientId: string;
  /** Opened over the list on a phone: focus moves here, and Esc goes back. */
  phoneOpen?: boolean;
  /** Open another client (the one a duplicate was merged into). */
  onOpenClient?: (id: string) => void;
  /** Back to the list (a phone), or nothing chosen (after a delete). */
  onClose: () => void;
  /** The list's copy is stale: reload it. */
  onChanged: () => void;
}) {
  const [data, setData] = useState<Profile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  // Which popup is open over the profile.
  const [popup, setPopup] = useState<"test" | "history" | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [notes, setNotes] = useState("");
  const [testDay, setTestDay] = useState("");
  const [saving, setSaving] = useState<"notes" | "test" | "details" | "delete" | null>(null);
  const [editing, setEditing] = useState(false);
  const [details, setDetails] = useState({ firstName: "", lastName: "", phone: "", email: "" });
  const { t, lang, locale, clock } = useT();
  const me = useMe();
  const { confirm, notify } = useDialogs();
  // Members can change a client but not delete one; the API refuses them too.
  const canDelete = me !== null && me.role !== "member";

  // Bumped to read the client again (after a merge into this card).
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    apiFetch(`/api/clients/${clientId}`)
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Profile) => {
        if (!live) return;
        setData(d);
        setNotes(d.client.notes ?? "");
      })
      .catch(() => {
        if (!live) return;
        setLoadFailed(true);
        // Shown over the card already open, when it is a reload that failed.
        setError(t("client.loadFailed"));
      });
    return () => {
      live = false;
    };
  }, [clientId, t, reload]);

  // Over the list on a phone: start at the top of the profile, not on the list's row.
  const isPhone = () => !window.matchMedia("(min-width: 64rem) and (min-height: 31.25rem)").matches;
  useEffect(() => {
    if (phoneOpen && isPhone()) root.current?.querySelector<HTMLElement>("[data-back]")?.focus();
  }, [phoneOpen]);

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Escape" || !phoneOpen || !isPhone() || e.defaultPrevented) return;
    // Not from a dialog opened here (a portal, whose keys still bubble here): Esc closes that.
    if (!(e.target instanceof Node) || !root.current?.contains(e.target)) return;
    // Not while editing: Esc there is for the field.
    if (e.target instanceof HTMLElement && e.target.closest("input, textarea, select")) return;
    e.preventDefault();
    onClose();
  }

  const client = data?.client ?? null;

  function startEditing() {
    if (!client) return;
    setDetails({
      firstName: client.firstName ?? client.name ?? "",
      lastName: client.lastName ?? "",
      phone: client.phone ?? "",
      email: client.email ?? "",
    });
    setError(null);
    setEditing(true);
  }

  /** Only what changed is sent, so an untouched number is not re-checked. */
  async function saveDetails() {
    if (!client) return;
    const body: Record<string, string> = {};
    if (details.firstName.trim() !== (client.firstName ?? client.name ?? "")) body.firstName = details.firstName;
    if (details.lastName.trim() !== (client.lastName ?? "")) body.lastName = details.lastName;
    if (details.phone.trim() !== (client.phone ?? "")) body.phone = details.phone;
    if (details.email.trim() !== (client.email ?? "")) body.email = details.email;
    if (Object.keys(body).length === 0) {
      setEditing(false);
      return;
    }
    await save("details", body);
  }

  async function save(kind: "notes" | "test" | "details", body: Record<string, unknown>) {
    if (!client || !data) return;
    setSaving(kind);
    setError(null);
    // Notes and a patch test say how it went in a toast, where it is seen
    // wherever the profile is scrolled; the details form says so beside it.
    const failed = (message: string) => (kind === "details" ? setError(message) : notify(message));
    try {
      const res = await apiFetch(`/api/clients/${client.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        failed(d.error || t("client.saveFailed"));
        return;
      }
      setData({
        ...data,
        client: {
          ...client,
          name: d.client.name,
          firstName: d.client.firstName,
          lastName: d.client.lastName,
          phone: d.client.phone,
          email: d.client.email,
          contactLead: d.client.contactLead,
          notes: d.client.notes,
          patchTestAt: d.client.patchTestAt,
        },
      });
      // Notes being typed are kept when something else is saved, and when
      // more was typed while these saved.
      if (kind === "notes") {
        const sent = String(body.notes ?? "");
        setNotes((cur) => (cur === sent ? (d.client.notes ?? "") : cur));
      }
      if (kind === "details") setEditing(false);
      if (kind === "test") setPopup(null);
      notify(kind === "notes" ? t("client.notesSaved") : kind === "test" ? t("client.testSaved") : t("client.detailsSaved"), "success");
      // The list shows no notes: it is not reloaded (and scrolled back) for them.
      if (kind !== "notes") onChanged();
    } catch {
      failed(t("client.saveFailed"));
    } finally {
      setSaving(null);
    }
  }

  async function deleteThisClient() {
    if (!client) return;
    const name = client.name ?? t("client.client");
    const yes = await confirm({
      title: t("client.deleteConfirmTitle", { name }),
      body: t("client.deleteConfirmBody"),
      confirmLabel: t("common.delete"),
      destructive: true,
    });
    if (!yes) return;
    setSaving("delete");
    try {
      const res = await apiFetch(`/api/clients/${client.id}`, { method: "DELETE" });
      if (!res.ok) {
        notify(t("client.deleteFailed"));
        return;
      }
      notify(t("client.deleted", { name }), "success");
      onChanged();
      onClose();
    } catch {
      notify(t("client.deleteFailed"));
    } finally {
      setSaving(null);
    }
  }

  if (!data || !client) {
    return (
      <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
        <BackBar onBack={onClose} t={t} />
        <div className="p-6">
          {loadFailed ? (
            <div role="alert" className="flex flex-col items-start gap-3">
              <p className="text-sm font-medium">{t("client.loadFailed")}</p>
              <Button
                variant="outline"
                className="phone:h-11"
                onClick={() => {
                  setLoadFailed(false);
                  setError(null);
                  setReload((n) => n + 1);
                }}
              >
                <RotateCw aria-hidden="true" />
                {t("clients.tryAgain")}
              </Button>
            </div>
          ) : (
            <div className="space-y-3" role="status">
              <span className="sr-only">{t("common.loading")}</span>
              <Skeleton className="h-14 w-2/3 rounded-xl" />
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-32 rounded-xl" />
            </div>
          )}
        </div>
      </div>
    );
  }

  const { appointments: bookings, timeZone, summary } = data;
  const now = Date.now();
  const upcoming = bookings
    .filter((b) => b.status === "booked" && new Date(b.startsAt).getTime() >= now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const past = bookings.filter((b) => !upcoming.includes(b));
  // A booking flagged as needing a test, with none on record since.
  const testNeededFor = client.patchTestAt ? undefined : upcoming.find((b) => b.patchTestRequired);
  const notesChanged = notes.trim() !== (client.notes ?? "");
  const phone = client.phone ?? client.contactLead?.phone ?? null;
  const chat = data.chats[0] ?? null;
  const first = client.firstName ?? client.name?.split(/\s+/)[0] ?? t("client.client");
  // What their visits add up to, in a line; nothing until they have been in.
  const stats =
    summary.visits > 0
      ? [
          t("client.stat.visits", { n: summary.visits }),
          summary.spentMinor > 0 ? t("client.stat.spent", { amount: formatMoneyShort(summary.spentMinor) }) : null,
          summary.noShows > 0 ? t("client.stat.noShows", { n: summary.noShows }) : null,
        ].filter((x) => x !== null)
      : [];

  // When they were last in: booked or completed, and past (as lib/client-summary counts a visit).
  const lastIn = past.find((b) => b.status === "completed" || b.status === "booked");
  const name = client.name ?? t("client.client");
  const testOnRecord = client.patchTestAt ? t("client.lastDone", { day: longDay(client.patchTestAt, locale) }) : t("client.noneOnRecord");

  type HistoryItem = { key: string; at: string; node: React.ReactNode };
  const history: HistoryItem[] = [
    ...past.map((b) => ({ key: `b-${b.id}`, at: b.startsAt, node: <BookingRow b={b} timeZone={timeZone} testOnRecord={Boolean(client.patchTestAt)} /> })),
    ...data.callbacks.map((c) => ({
      key: `c-${c.id}`,
      at: c.createdAt,
      node: <CallbackRowView c={c} timeZone={timeZone} />,
    })),
    ...data.chats.map((c) => ({
      key: `m-${c.id}`,
      at: c.lastMessageAt,
      node: (
        <HistoryLine
          icon={<MessageCircle className="h-3.5 w-3.5" />}
          tone="bg-muted text-primary"
          title={t("client.chatOn", { channel: channelLabel(c.channel, t) ?? c.channel })}
          sub={t("client.chatLast", { when: when(c.lastMessageAt, timeZone, lang, clock) })}
          right={
            <Link href={chatHref(c)} className="inline-flex items-center rounded-md px-1 text-[13px] font-semibold text-primary hover:underline phone:min-h-11 phone:px-2">
              {t("client.openChat")}
            </Link>
          }
        />
      ),
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  // Newest first, under the year each was in.
  const years: { year: string; items: HistoryItem[] }[] = [];
  for (const h of history) {
    const year = yearOf(h.at, timeZone);
    if (years.at(-1)?.year !== year) years.push({ year, items: [] });
    years.at(-1)!.items.push(h);
  }

  const messageLabel = chat ? (channelLabel(chat.channel, t) ?? t("client.text")) : t("client.text");

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex min-h-0 flex-1 flex-col">
      <BackBar onBack={onClose} t={t} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Who they are */}
        <div className="flex items-center gap-x-3.5 gap-y-3 border-border px-4 pt-4 md:flex-wrap md:border-b md:px-7 md:pb-5 md:pt-6">
          <div className="flex min-w-0 flex-1 items-center gap-3.5 md:basis-72">
            <span
              className={cn(
                "flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-lg font-bold",
                avatarColorFor(client.id)
              )}
              aria-hidden="true"
            >
              {initialsFor(client.name, client.phone ?? "?")}
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="truncate font-heading text-[1.35rem] font-semibold leading-tight tracking-tight">{name}</h2>
              <p className="truncate text-[13px] text-muted-foreground">
                {
                  client.phone ??
                    (client.contactLead
                      ? client.contactLead.phone
                        ? t("client.throughOn", { name: client.contactLead.name ?? t("client.anotherClient"), phone: client.contactLead.phone })
                        : t("client.through", { name: client.contactLead.name ?? t("client.anotherClient") })
                      : null)
                }
              </p>
              <p className="text-[13px] text-muted-foreground tabular-nums">
                {[t("client.since", { date: format(new Date(client.createdAt), "MMM yyyy", { locale: DATE_FNS_LOCALE[lang] }) }), ...stats].map((x, i) => (
                  <Fragment key={x}>
                    {i > 0 && " · "}
                    <span className="whitespace-nowrap">{x}</span>
                  </Fragment>
                ))}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 gap-2">
            {/* Reach them, book them. On a phone these sit along the bottom instead. */}
            <Link
              href={withAsOrg(`/calendar?bookFor=${encodeURIComponent(client.id)}`)}
              className={cn(buttonVariants(), ICON_BUTTON)}
              aria-label={t("client.book")}
              title={t("client.book")}
            >
              <CalendarPlus />
            </Link>
            {phone && (
              <a href={`tel:${phone}`} className={cn(buttonVariants({ variant: "outline" }), ICON_BUTTON)} aria-label={t("client.call")} title={t("client.call")}>
                <Phone />
              </a>
            )}
            {chat ? (
              <Link href={chatHref(chat)} className={cn(buttonVariants({ variant: "outline" }), ICON_BUTTON)} aria-label={messageLabel} title={messageLabel}>
                <MessageCircle />
              </Link>
            ) : (
              phone && (
                <a href={`sms:${phone}`} className={cn(buttonVariants({ variant: "outline" }), ICON_BUTTON)} aria-label={messageLabel} title={messageLabel}>
                  <MessageCircle />
                </a>
              )
            )}
            {client.email && (
              <a
                href={`mailto:${client.email}`}
                className={cn(buttonVariants({ variant: "outline" }), ICON_BUTTON)}
                aria-label={`${t("client.email")}: ${client.email}`}
                title={client.email}
              >
                <Mail />
              </a>
            )}
            {!editing && (
              <Button
                variant="outline"
                className="size-10 phone:size-11 [&_svg]:size-[18px]!"
                onClick={startEditing}
                aria-label={t("client.editDetails")}
                title={t("client.editDetails")}
              >
                <Pencil />
              </Button>
            )}
          </div>
        </div>

        {editing && (
          <form
            className="mx-4 mt-3 grid grid-cols-2 gap-2 rounded-2xl border border-border p-3 md:mx-7"
            onSubmit={(e) => {
              e.preventDefault();
              void saveDetails();
            }}
          >
            <DetailField id="client-first-name" label={t("client.firstName")} value={details.firstName} onChange={(v) => setDetails({ ...details, firstName: v })} autoComplete="given-name" required />
            <DetailField id="client-last-name" label={t("client.lastName")} value={details.lastName} onChange={(v) => setDetails({ ...details, lastName: v })} autoComplete="family-name" />
            <DetailField
              id="client-phone"
              label={t("client.mobile")}
              type="tel"
              value={details.phone}
              onChange={(v) => setDetails({ ...details, phone: v })}
              autoComplete="tel"
              placeholder={client.contactLead ? t("client.through", { name: client.contactLead.name ?? t("client.anotherClient") }) : undefined}
            />
            <DetailField id="client-email" label={t("client.email")} type="email" value={details.email} onChange={(v) => setDetails({ ...details, email: v })} autoComplete="email" />
            <div className="col-span-2 flex gap-2 pt-1">
              <Button type="submit" size="sm" disabled={saving !== null || !details.firstName.trim()}>
                {saving === "details" ? t("common.saving") : t("client.saveDetails")}
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={saving !== null} onClick={() => setEditing(false)}>
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        )}

        {error && (
          <div role="alert" className="mx-4 mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-red-700 md:mx-7">
            <p>{error}</p>
            {/* A reload (after a merge) that failed: the card shown may be stale. */}
            {loadFailed && (
              <Button
                variant="outline"
                size="sm"
                className="phone:h-11"
                onClick={() => {
                  setLoadFailed(false);
                  setError(null);
                  setReload((n) => n + 1);
                }}
              >
                <RotateCw aria-hidden="true" />
                {t("clients.tryAgain")}
              </Button>
            )}
          </div>
        )}

        <div className="flex flex-col gap-5 px-4 pb-8 pt-4 md:px-7 md:pb-28 md:pt-5">
          {/* Possibly someone already on file: merge, or say not. */}
          {client.possibleDuplicateOf && (
            <DuplicateCheck
              client={{ id: client.id, name: client.name, phone: client.phone, email: client.email, source: client.source, summary }}
              match={client.possibleDuplicateOf}
              timeZone={timeZone}
              onCleared={() => {
                setData({ ...data, client: { ...client, possibleDuplicateOf: null } });
                onChanged();
              }}
              onMerged={(keptId) => {
                onChanged();
                if (keptId === client.id) setReload((n) => n + 1);
                else onOpenClient?.(keptId);
              }}
            />
          )}

          {client.dependents.length > 0 && (
            <p className="text-[13px] text-muted-foreground">
              {t("client.alsoBooksFor", { names: client.dependents.map((d) => d.name ?? t("client.someone")).join(", ") })}
            </p>
          )}

          {/* Notes: what to know before they sit down, so first. */}
          <section aria-labelledby="notes-heading">
            <h3 id="notes-heading" className={HEADING}>
              {t("client.notes")}
            </h3>
            <Textarea
              aria-labelledby="notes-heading"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              // Saved on leaving the box, so notes typed are not lost by
              // picking another client before pressing Save.
              onBlur={() => {
                if (notesChanged && saving === null) void save("notes", { notes });
              }}
              rows={3}
              placeholder={t("client.notesPlaceholder")}
              className="mt-2 border-cornsilk-400 bg-cornsilk-500/40 placeholder:text-muted-foreground"
            />
            {notesChanged && (
              <Button size="sm" className="mt-2 phone:h-11" disabled={saving !== null} onClick={() => save("notes", { notes })}>
                {saving === "notes" ? t("common.saving") : t("client.saveNotes")}
              </Button>
            )}
          </section>

          {/* Coming up */}
          <section aria-labelledby="coming-heading">
            <h3 id="coming-heading" className={cn(HEADING, "mb-2")}>
              {t("client.comingUp")}
            </h3>
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("client.nothingComing")}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {upcoming.map((b) => (
                  <li key={b.id}>
                    <BookingRow
                      b={b}
                      timeZone={timeZone}
                      testOnRecord={Boolean(client.patchTestAt)}
                      upcoming
                      className="rounded-2xl bg-muted px-4 py-3 hover:bg-tea-green-800"
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* A line each, opening in a popup: neither grows the page. */}
          <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
            <PopupLine
              title={t("client.patchTest")}
              sub={
                testNeededFor
                  ? t("client.testNeededBefore", { service: testNeededFor.serviceText, day: weekdayDay(testNeededFor.startsAt, timeZone, lang) })
                  : testOnRecord
              }
              alert={Boolean(testNeededFor)}
              onClick={() => {
                setTestDay(todayLocal());
                setPopup("test");
              }}
            />
            <PopupLine
              title={t("client.history")}
              sub={
                lastIn
                  ? t("client.lastInFor", { date: shortDay(lastIn.startsAt, timeZone, lang), service: lastIn.serviceText, stylist: lastIn.stylistName })
                  : t("clients.notInYet")
              }
              count={history.length}
              // Nothing to open.
              disabled={history.length === 0}
              onClick={() => setPopup("history")}
            />
          </div>

          {canDelete && (
            <section aria-labelledby="delete-heading" className="space-y-2 border-t pt-5">
              <h3 id="delete-heading" className={HEADING}>
                {t("client.deleteHeading")}
              </h3>
              <p className="text-[13px] text-muted-foreground">
                {client.dependents.length > 0
                  ? t("client.deleteBlockedDependents", { names: client.dependents.map((d) => d.name ?? t("client.someone")).join(", ") })
                  : upcoming.length > 0
                    ? t("client.deleteBlockedUpcoming")
                    : t("client.deleteHint")}
              </p>
              <Button
                size="sm"
                variant="outline"
                className="border-red-200 text-red-700 hover:bg-red-50 hover:text-red-800 phone:h-11"
                disabled={saving !== null || upcoming.length > 0 || client.dependents.length > 0}
                onClick={() => void deleteThisClient()}
              >
                <Trash2 />
                {t("client.deleteHeading")}
              </Button>
            </section>
          )}
        </div>
      </div>

      {/* A phone's actions, along the bottom. */}
      <div className="grid shrink-0 grid-cols-3 gap-2 border-t border-border bg-card px-4 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3 md:hidden">
        {phone ? (
          <a href={`tel:${phone}`} className={cn(buttonVariants({ variant: "outline" }), BAR_BUTTON)} aria-label={t("client.call")}>
            <Phone />
          </a>
        ) : (
          <span />
        )}
        {chat ? (
          <Link href={chatHref(chat)} className={cn(buttonVariants({ variant: "outline" }), BAR_BUTTON)} aria-label={messageLabel}>
            <MessageCircle />
          </Link>
        ) : phone ? (
          <a href={`sms:${phone}`} className={cn(buttonVariants({ variant: "outline" }), BAR_BUTTON)} aria-label={messageLabel}>
            <MessageCircle />
          </a>
        ) : (
          <span />
        )}
        <Link
          href={withAsOrg(`/calendar?bookFor=${encodeURIComponent(client.id)}`)}
          className={cn(buttonVariants(), BAR_BUTTON)}
          aria-label={`${t("client.book")} ${first}`}
        >
          <CalendarPlus />
        </Link>
      </div>

      <Dialog open={popup === "test"} onOpenChange={(open) => !open && setPopup(null)}>
        <DialogContent className={cn("sm:max-w-[25rem]", PHONE_SHEET)}>
          <DialogHeader className="gap-1 pr-10">
            <DialogTitle className="font-heading text-lg font-semibold">{t("client.patchTest")}</DialogTitle>
            <p className="text-[13px] text-muted-foreground">
              {name} · {testOnRecord}
            </p>
          </DialogHeader>
          {testNeededFor && (
            <p className="flex items-start gap-1.5 rounded-xl bg-red-50 px-3 py-2.5 text-[13px] text-red-900">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {t("client.testNeededFor", { service: testNeededFor.serviceText, when: when(testNeededFor.startsAt, timeZone, lang, clock) })}
            </p>
          )}
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save("test", { patchTestAt: testDay });
            }}
          >
            <div>
              <label htmlFor="patch-test-day" className="block text-xs text-muted-foreground">
                {t("client.testDoneOn")}
              </label>
              <Input
                id="patch-test-day"
                type="date"
                value={testDay}
                max={todayLocal()}
                onChange={(e) => setTestDay(e.target.value)}
                className="mt-1 h-10 tabular-nums phone:h-12"
                aria-describedby={testDay ? "patch-test-day-words" : undefined}
              />
              {/* The browser's date box follows its own language; the day in the app's. */}
              {testDay && (
                <p id="patch-test-day-words" className="mt-1 text-xs text-muted-foreground">
                  {longDay(testDay, locale)}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="submit" className="h-10 flex-1 phone:h-12" disabled={!testDay || saving !== null || testDay === client.patchTestAt}>
                {saving === "test" ? t("common.saving") : t("client.recordTest")}
              </Button>
              {client.patchTestAt && (
                <Button type="button" variant="ghost" className="h-10 px-4 phone:h-12" disabled={saving !== null} onClick={() => void save("test", { patchTestAt: null })}>
                  {t("client.clear")}
                </Button>
              )}
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={popup === "history"} onOpenChange={(open) => !open && setPopup(null)}>
        <DialogContent
          className={cn("flex max-h-[min(43.75rem,calc(100dvh-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-[32.5rem]", PHONE_SHEET, "phone:overflow-hidden")}
        >
          <DialogHeader className="shrink-0 gap-1 border-b border-border px-5 pb-3 pt-5 pr-14 md:px-6">
            <DialogTitle className="font-heading text-lg font-semibold">{t("client.history")}</DialogTitle>
            <p className="text-[13px] text-muted-foreground tabular-nums">{[name, ...stats].join(" · ")}</p>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {years.map((y) => (
              <section key={y.year} aria-label={y.year}>
                <h3 className="sticky top-0 z-10 border-b border-border bg-popover px-5 py-2 text-xs font-semibold text-muted-foreground tabular-nums md:px-6">{y.year}</h3>
                <ul className="divide-y divide-border px-5 md:px-6">
                  {y.items.map((h) => (
                    <li key={h.key} className="py-2.5">
                      {h.node}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A section's title: readable, in the words' own case. */
const HEADING = "text-sm font-semibold";

/** An action beside their name: an icon alone, its name on hover and read out. Not on a phone, which has the bar. */
const ICON_BUTTON = "hidden size-10 md:inline-flex [&_svg]:size-[18px]!";
/** The same along the bottom of a phone. */
const BAR_BUTTON = "h-12 rounded-[14px] [&_svg]:size-5!";

/** One line of the profile that opens in a popup: what it is, and the latest of it. */
function PopupLine({
  title,
  sub,
  count,
  alert,
  disabled,
  onClick,
}: {
  title: string;
  sub: string;
  count?: number;
  /** Something wants doing: in red. */
  alert?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        alert ? "bg-red-50 hover:bg-red-100/70" : "enabled:hover:bg-muted"
      )}
    >
      <span className="min-w-0 flex-1">
        <span className={cn("block", HEADING)}>{title}</span>
        <span className={cn("block text-[13px] tabular-nums", alert ? "text-red-800" : "text-muted-foreground")}>{sub}</span>
      </span>
      {Boolean(count) && <span className="text-[13px] font-semibold text-muted-foreground tabular-nums">{count}</span>}
      {!disabled && <ChevronRight className="h-[18px] w-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />}
    </button>
  );
}

function BackBar({ onBack, t }: { onBack: () => void; t: Translate }) {
  return (
    <div className="flex shrink-0 items-center px-2 pt-2 lg:hidden">
      <button
        type="button"
        data-back
        onClick={onBack}
        className="flex h-11 items-center gap-1 rounded-lg px-2 text-[15px] font-semibold text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronLeft className="h-5 w-5" /> {t("client.back")}
      </button>
    </div>
  );
}

function HistoryLine({
  icon,
  tone,
  title,
  sub,
  right,
}: {
  icon: React.ReactNode;
  tone: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  right?: React.ReactNode;
}) {
  return (
    <div className="flex items-start gap-3 text-sm">
      <span className={cn("mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full", tone)} aria-hidden="true">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="font-medium">{title}</p>
        {sub && <div className="text-xs text-muted-foreground tabular-nums">{sub}</div>}
      </div>
      {right && <div className="shrink-0 text-right">{right}</div>}
    </div>
  );
}

function BookingRow({
  b,
  timeZone,
  testOnRecord,
  upcoming,
  className,
}: {
  b: Booking;
  timeZone: string;
  testOnRecord: boolean;
  upcoming?: boolean;
  /** How the link looks; a list row's hover by default. */
  className?: string;
}) {
  const { t, lang, clock } = useT();
  const status = appointmentStatus(b.status);
  const textFailed = Boolean(b.confirmationError && !b.confirmationSentAt);
  const failureKey = textFailed ? textFailureKey(b.confirmationError) : null;
  const failureReason = failureKey ? t(failureKey) : b.confirmationError && shownFailureReason(b.confirmationError);
  const needsTest = b.patchTestRequired && !testOnRecord;
  // Booked, and its time gone: nobody marked it done or a no-show.
  const unclosed = !upcoming && b.status === "booked";
  const label = unclosed
    ? t("client.notCheckedOut")
    : (STATUS_KEYS as readonly string[]).includes(b.status)
      ? t(`status.${b.status as (typeof STATUS_KEYS)[number]}`)
      : status.label;
  const icon = b.status === "completed" ? <Check className="h-3.5 w-3.5" /> : b.status === "booked" ? <CalendarPlus className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />;
  const tone =
    b.status === "completed"
      ? "bg-tea-green-900 text-tea-green-200"
      : b.status === "booked"
        ? "bg-papaya-whip-500 text-papaya-whip-100"
        : "bg-red-50 text-red-800";
  const sub = (
    <>
      {upcoming ? (
        when(b.startsAt, timeZone, lang, clock)
      ) : unclosed ? (
        <>
          {b.stylistName} · <span className={cn(STATUS_BADGE, "bg-papaya-whip-500 text-papaya-whip-100")}>{label}</span>
        </>
      ) : (
        `${b.stylistName} · ${label}`
      )}
      {(needsTest || textFailed) && (
        <span className="ml-1.5 inline-flex flex-wrap gap-1 align-middle">
          {needsTest && <span className={cn(STATUS_BADGE, PATCH_TEST_BADGE)}>{t("client.testNeeded")}</span>}
          {textFailed && <span className={cn(STATUS_BADGE, SMS_STATUS.failed.className)}>{t("client.textFailed")}</span>}
        </span>
      )}
      {/* Why it did not go, in words, or as stored when it is not one we know. */}
      {textFailed && <span className="mt-0.5 block text-xs">{failureReason}</span>}
    </>
  );
  // A tap opens the booking itself in the diary, not just its day.
  return (
    <Link
      href={bookingHref(b.id, b.startsAt, timeZone)}
      className={cn(
        "block transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className ?? "-mx-2 rounded-lg px-2 py-1 hover:bg-muted"
      )}
    >
      <HistoryLine
        icon={icon}
        tone={upcoming ? "bg-card text-primary" : tone}
        title={upcoming ? `${b.serviceText} · ${b.stylistName}` : b.serviceText}
        sub={sub}
        right={
          <>
            {!upcoming && <p className="text-xs text-muted-foreground tabular-nums">{dayMonth(b.startsAt, timeZone, lang)}</p>}
            {b.amountMinor !== null && <p className="text-[13px] font-semibold tabular-nums">{formatMoney(b.amountMinor)}</p>}
          </>
        }
      />
    </Link>
  );
}

function CallbackRowView({ c, timeZone }: { c: CallbackItem; timeZone: string }) {
  const { t, lang } = useT();
  const outcome =
    c.status === "pending"
      ? t("client.waitingCallback")
      : c.outcome && (OUTCOMES as readonly string[]).includes(c.outcome)
        ? t(`callbacks.outcome.${c.outcome as (typeof OUTCOMES)[number]}`)
        : c.status === "missed"
          ? t("callbacks.status.missed")
          : t("callbacks.status.completed");
  return (
    <HistoryLine
      icon={<Phone className="h-3.5 w-3.5" />}
      tone="bg-papaya-whip-800 text-papaya-whip-200"
      title={c.couldNotBook ? t("client.couldNotBookMsg") : t("client.leftMessage")}
      sub={
        <>
          {c.notes?.trim() && <span className="line-clamp-2">“{c.notes.trim()}”</span>}
          <span>
            {outcome}
            {c.handledBy && c.status !== "pending" ? ` · ${c.handledBy}` : ""}
          </span>
        </>
      }
      right={<p className="text-xs text-muted-foreground tabular-nums">{dayMonth(c.createdAt, timeZone, lang)}</p>}
    />
  );
}

function DetailField({
  id,
  label,
  value,
  onChange,
  type = "text",
  autoComplete,
  placeholder,
  required,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  autoComplete?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-xs text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required={required}
        className="mt-1 h-8"
      />
    </div>
  );
}
