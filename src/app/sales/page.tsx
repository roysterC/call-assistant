"use client";

/**
 * Takings for a day, a week, a month or a year.
 *
 * Two totals, never added together. "Taken" is money the desk actually
 * recorded against a finished appointment. "Still booked" is what the diary
 * holds at list price. One is revenue and the other is a hope, and a report
 * that sums them is how a salon ends up arguing with its own accountant.
 *
 * Past appointments nobody marked done are counted under "Still booked", so
 * a line says how many there are and shows just those, each opening the
 * booking in the diary to record what they paid. On a phone each sale is a
 * two-line row, the amount beside the name, instead of a table too wide to see.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Receipt, RotateCw } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { apiFetch } from "@/lib/api-fetch";
import { bookingHref } from "@/lib/booking-link";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { useT } from "@/components/providers/language-provider";
import { dateClockTime } from "@/lib/i18n";
import { formatMoney, formatMoneyShort } from "@/lib/money";
import { APPOINTMENT_STATUS, STATUS_BADGE } from "@/lib/status-styles";
import { DataTable, PersonCell, type ColumnDef } from "@/components/ui/data-table";
import {
  describePeriod,
  PERIOD_KINDS,
  resolvePeriod,
  shiftPeriod,
  type PeriodKind,
} from "@/lib/sales-period";

interface SaleRow {
  id: string;
  date: string;
  startsAt: string;
  endsAt: string;
  clientName: string | null;
  serviceText: string;
  stylistName: string;
  status: string;
  source: string;
  amountMinor: number | null;
  listPriceMinor: number | null;
}

interface Totals {
  takenMinor: number;
  expectedMinor: number;
  takenCount: number;
  unpricedCount: number;
  bookedCount: number;
  noShowCount: number;
  byStylist: Array<{ name: string; minor: number; count: number }>;
  byService: Array<{ name: string; minor: number; count: number }>;
}


const DEFAULT_TZ = "Europe/London";
/** Sales a phone's list shows at first, and adds each time. */
const PHONE_PAGE = 50;

/** The statuses with a name of their own in every language. */
const STATUSES = ["booked", "completed", "cancelled", "no_show"] as const;

function todayIn(tz: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

export default function SalesPage() {
  const [timeZone, setTimeZone] = useState(DEFAULT_TZ);
  const router = useRouter();
  const { t, clock, locale } = useT();
  const [kind, setKind] = useState<PeriodKind>("month");
  const [anchor, setAnchor] = useState(() => todayIn(DEFAULT_TZ));

  const [rows, setRows] = useState<SaleRow[]>([]);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [loading, setLoading] = useState(true);
  // Why it failed: no connection, or the server.
  const [failed, setFailed] = useState<"offline" | "server" | null>(null);
  // More than the API returns at once: the list is not the whole period.
  const [truncated, setTruncated] = useState(false);
  // A period from the address (/sales?period=week&anchor=…) is kept over today's.
  const fromUrl = useRef(false);
  // Only the past appointments nobody has marked done.
  const [onlyOpen, setOnlyOpen] = useState(false);
  // How many a phone's list shows; more on asking.
  const [phoneShown, setPhoneShown] = useState(PHONE_PAGE);
  // Bumped per request, so an older period's answer arriving last is dropped.
  const generation = useRef(0);
  const periodHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch("/api/settings");
        const { settings } = await res.json();
        if (settings?.timezone) {
          setTimeZone(settings.timezone);
          if (!fromUrl.current) setAnchor(todayIn(settings.timezone));
        }
      } catch {
        // Defaults are fine; the window is still correct for London.
      }
    })();
  }, []);

  // The period the address names, once: Back from a booking returns to it.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const k = q.get("period") as PeriodKind | null;
    const a = q.get("anchor");
    if (k && (PERIOD_KINDS as readonly string[]).includes(k)) setKind(k);
    if (a && /^\d{4}-\d{2}-\d{2}$/.test(a)) {
      fromUrl.current = true;
      setAnchor(a);
    }
  }, []);
  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("period", kind);
    url.searchParams.set("anchor", anchor);
    window.history.replaceState(window.history.state, "", url);
  }, [kind, anchor]);

  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    setFailed(null);
    // Nothing of the last period stays on screen under the new one's name.
    setRows([]);
    setTotals(null);
    try {
      let res: Response;
      try {
        res = await apiFetch(`/api/sales?period=${kind}&anchor=${anchor}`);
      } catch {
        if (mine === generation.current) setFailed("offline");
        return;
      }
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (mine !== generation.current) return;
      setRows(data.rows ?? []);
      setTotals(data.totals ?? null);
      setTruncated(Boolean(data.truncated));
    } catch {
      if (mine !== generation.current) return;
      setFailed("server");
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [kind, anchor]);

  // A new period starts from the whole list, and a phone's first page.
  useEffect(() => {
    setOnlyOpen(false);
    setPhoneShown(PHONE_PAGE);
  }, [kind, anchor]);

  useEffect(() => {
    load();
  }, [load]);

  const period = useMemo(
    () => resolvePeriod(kind, anchor, timeZone),
    [kind, anchor, timeZone]
  );

  const today = todayIn(timeZone);
  const isCurrent = useMemo(() => {
    const now = resolvePeriod(kind, today, timeZone);
    return now.firstDate === period.firstDate;
  }, [kind, today, timeZone, period.firstDate]);

  // Past, still "booked": nobody has recorded how it went or what they paid.
  const nowIso = new Date().toISOString();
  // (By its end: one still under way is not late.)
  const open = rows.filter((r) => r.status === "booked" && r.endsAt < nowIso);
  const shownRows = onlyOpen ? open : rows;

  // "24 Nov, 2:30pm", on the person's own 12- or 24-hour clock.
  const when = { format: (at: Date) => dateClockTime(at, clock, timeZone, locale, { weekday: false }) };
  const statusLabel = (status: string) =>
    (STATUSES as readonly string[]).includes(status) ? t(`status.${status as (typeof STATUSES)[number]}`) : status.replace(/_/g, " ");
  const columns: ColumnDef<SaleRow>[] = [
    {
      id: "client",
      header: t("sales.client"),
      accessorFn: (r) => r.clientName ?? t("sales.walkIn"),
      cell: ({ row: { original: r } }) => <PersonCell name={r.clientName ?? t("sales.walkIn")} detail={r.serviceText} />,
    },
    {
      id: "date",
      header: t("sales.date"),
      accessorFn: (r) => r.startsAt,
      meta: { className: "whitespace-nowrap tabular-nums text-muted-foreground" },
      cell: ({ row: { original: r } }) => when.format(new Date(r.startsAt)),
    },
    { id: "stylist", header: t("sales.stylist"), accessorKey: "stylistName", meta: { className: "whitespace-nowrap" } },
    {
      id: "status",
      header: t("sales.status"),
      accessorFn: (r) => statusLabel(r.status),
      cell: ({ row: { original: r } }) => <StatusBadge status={r.status} label={statusLabel(r.status)} />,
    },
    {
      // A figure in brackets is the list price, not money taken.
      id: "amount",
      header: t("sales.amount"),
      accessorFn: (r) => r.amountMinor ?? -1,
      meta: { align: "right", className: "whitespace-nowrap" },
      cell: ({ row: { original: r } }) => <Amount r={r} />,
    },
  ];

  return (
    // A column whose order can change: on a phone the breakdowns follow the list.
    <div className="flex flex-col gap-5">
      <PageHeader title={t("sales.title")} />

      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label={t("sales.periodLabel")} className="flex gap-1.5">
          {PERIOD_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              aria-pressed={kind === k}
              className={cn(
                "h-8 shrink-0 rounded-full border px-3 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:h-11 phone:px-4",
                kind === k ? "border-foreground bg-foreground text-background" : "border-tea-green-700 bg-card hover:bg-tea-green-900"
              )}
            >
              {t(`sales.period.${k}`)}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="icon-sm"
            className="rounded-full phone:size-11"
            onClick={() => setAnchor(shiftPeriod(kind, anchor, -1))}
            aria-label={t("sales.previous")}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            className="rounded-full phone:size-11"
            onClick={() => setAnchor(shiftPeriod(kind, anchor, 1))}
            aria-label={t("sales.next")}
          >
            <ChevronRight className="h-4 w-4" />
          </Button>
          <h2 ref={periodHeading} tabIndex={-1} className="ml-1 text-sm font-semibold tabular-nums focus-visible:outline-none">{describePeriod(period, locale)}</h2>
          {!isCurrent && (
            <Button variant="ghost" size="sm" className="text-primary phone:h-11" onClick={() => setAnchor(today)}>
              {t(`sales.this.${kind}`)}
            </Button>
          )}
        </div>
        {/* Always there, so the words are announced when they change. */}
        <span role="status" className="sr-only">
          {loading ? t("sales.loading") : ""}
        </span>
      </div>

      {truncated && !loading && <p className="text-xs text-muted-foreground">{t("sales.truncated")}</p>}

      {failed ? (
        <div role="alert">
          <EmptyState
            icon={Receipt}
            title={t("sales.loadFailed")}
            hint={failed === "offline" ? t("sales.loadFailedHint") : t("sales.serverFailedHint")}
            action={
              <Button
                variant="outline"
                className="phone:h-11"
                // The button goes with the error: focus lands on the period it loaded.
                onClick={() => void load().then(() => periodHeading.current?.focus())}
              >
                <RotateCw aria-hidden="true" />
                {t("sales.tryAgain")}
              </Button>
            }
          />
        </div>
      ) : (
        <>
          {/* While a period loads its tiles wait as placeholders, never showing the last one's figures. */}
          <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4" aria-busy={loading || undefined}>
            {loading || !totals ? (
              [0, 1, 2, 3].map((i) => <div key={i} className="h-[104px] animate-pulse rounded-2xl bg-muted" aria-hidden="true" />)
            ) : (
              <>
                <Tile label={t("sales.taken")} value={formatMoneyShort(totals.takenMinor)} strong>
                  {t("sales.finished", { n: totals.takenCount })}
                  {totals.unpricedCount > 0 && t("sales.noFigure", { n: totals.unpricedCount })}
                </Tile>
                <Tile label={t("sales.stillBooked")} value={formatMoneyShort(totals.expectedMinor)}>
                  {t("sales.atListPrice", { n: totals.bookedCount })}
                </Tile>
                <Tile
                  label={t("sales.average")}
                  value={formatMoneyShort(
                    totals.takenCount - totals.unpricedCount > 0
                      ? Math.round(totals.takenMinor / (totals.takenCount - totals.unpricedCount))
                      : null
                  )}
                >
                  {t("sales.perFinished")}
                </Tile>
                <Tile label={t("sales.noShows")} value={String(totals.noShowCount)}>
                  {t("sales.neitherTotal")}
                </Tile>
              </>
            )}
          </div>

          {/* Past appointments nobody closed: their money is not in Taken yet. */}
          {!loading && open.length > 0 && (
            <button
              type="button"
              aria-pressed={onlyOpen}
              onClick={() => setOnlyOpen(!onlyOpen)}
              className={cn(
                "flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:min-h-11",
                // Bronze for the count alone (DESIGN.md); the card itself stays plain.
                onlyOpen ? "border-foreground bg-card" : "border-border bg-card hover:bg-muted/60"
              )}
            >
              <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-light-bronze-500" aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold tabular-nums">{t("sales.notClosed", { n: open.length })}</span>
                <span className="block text-xs text-muted-foreground">{onlyOpen ? t("sales.notClosedShowAll") : t("sales.notClosedHint")}</span>
              </span>
            </button>
          )}

          {!loading && !onlyOpen && totals && totals.byStylist.length > 0 && (
            <div className="grid gap-2.5 phone:order-1 lg:grid-cols-2">
              <Breakdown title={t("sales.byStylist")} count={t("sales.stylists", { n: totals.byStylist.length })} items={totals.byStylist} />
              <Breakdown title={t("sales.byService")} count={t("sales.services", { n: Math.min(8, totals.byService.length) })} items={totals.byService.slice(0, 8)} />
            </div>
          )}

          {/* A phone: each sale on two lines, the amount beside the name. */}
          <div className="md:hidden">
            {loading ? null : shownRows.length === 0 ? (
              <EmptyState icon={Receipt} title={t(`sales.nothingIn.${kind}`)} className="py-8" />
            ) : (
              <>
                <ul className="overflow-hidden rounded-2xl bg-card ring-1 ring-border">
                  {[...shownRows]
                    .sort((x, y) => x.startsAt.localeCompare(y.startsAt))
                    .slice(0, phoneShown)
                    .map((r) => (
                      <li key={r.id} className="border-b border-border/60 last:border-0">
                        <Link
                          href={bookingHref(r.id, r.startsAt, timeZone)}
                          className="flex items-start gap-3 px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-semibold">{r.clientName ?? t("sales.walkIn")}</span>
                            <span className="block truncate text-xs text-muted-foreground">{r.serviceText} · {r.stylistName}</span>
                            <span className="block text-xs tabular-nums text-muted-foreground">{when.format(new Date(r.startsAt))}</span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-1">
                            <span className="text-right text-sm font-semibold tabular-nums">
                              <Amount r={r} />
                              {/* A bracketed figure says what it is here, not only in the footnote. */}
                              {r.amountMinor === null && r.status !== "no_show" && r.listPriceMinor !== null && (
                                <span className="block text-xs font-normal text-muted-foreground">{t("sales.listPrice")}</span>
                              )}
                            </span>
                            <StatusBadge status={r.status} label={statusLabel(r.status)} />
                          </span>
                        </Link>
                      </li>
                    ))}
                </ul>
                {shownRows.length > phoneShown && (
                  <Button variant="outline" className="mt-2.5 h-11 w-full" onClick={() => setPhoneShown((n) => n + PHONE_PAGE)}>
                    {t("sales.showMore", { n: shownRows.length - phoneShown })}
                  </Button>
                )}
              </>
            )}
          </div>

          <div className="hidden md:block">
            <DataTable
              columns={columns}
              data={shownRows}
              getRowId={(r) => r.id}
              // A sale is a booking: it opens in the diary, on its day.
              onRowClick={(r) => router.push(bookingHref(r.id, r.startsAt, timeZone))}
              rowLabel={(r) => `${r.clientName ?? t("sales.walkIn")}, ${r.serviceText}`}
              loading={loading}
              initialSorting={[{ id: "date", desc: false }]}
              pageSize={50}
              noun={t("sales.noun")}
              empty={
                <span className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
                  <Receipt className="h-4 w-4" aria-hidden="true" />
                  {t(`sales.nothingIn.${kind}`)}
                </span>
              }
            />
          </div>

          <p className="text-xs text-muted-foreground phone:order-2">{t("sales.footnote")}</p>
        </>
      )}
    </div>
  );
}

/** A total: its name, the figure, and a line saying what is in it. */
function Tile({ label, value, strong, children }: { label: string; value: string; strong?: boolean; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-card p-3.5 ring-1 ring-border md:p-4">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-xl font-semibold tabular-nums md:text-2xl", strong && "text-tea-green-200")}>{value}</p>
      <p className="mt-1 text-xs text-muted-foreground">{children}</p>
    </div>
  );
}

/**
 * What it came to. A figure in brackets is the list price, not money taken;
 * a no-show has none, so nothing reads as still owed.
 */
function Amount({ r }: { r: SaleRow }) {
  if (r.amountMinor !== null) return <>{formatMoney(r.amountMinor)}</>;
  if (r.status === "no_show" || r.listPriceMinor === null) return <span className="text-muted-foreground">—</span>;
  return <span className="text-muted-foreground">({formatMoney(r.listPriceMinor)})</span>;
}

function StatusBadge({ status, label }: { status: string; label: string }) {
  const tone = APPOINTMENT_STATUS[status] ?? APPOINTMENT_STATUS.booked;
  return <span className={cn(STATUS_BADGE, tone.className)}>{label}</span>;
}

/**
 * Closed until asked for: the totals and the bookings are what the page is
 * for, and two lists of bars above the table pushed it off the screen. The
 * summary names the biggest, which is usually what anyone opens it to see.
 */
function Breakdown({
  title,
  count,
  items,
}: {
  title: string;
  /** "4 therapists": how many are in it. */
  count: string;
  items: Array<{ name: string; minor: number; count: number }>;
}) {
  const { t } = useT();
  const max = Math.max(...items.map((i) => i.minor), 1);
  const top = items.reduce<(typeof items)[number] | null>((a, i) => (!a || i.minor > a.minor ? i : a), null);
  return (
    <details className="group self-start rounded-2xl bg-card ring-1 ring-border">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 rounded-2xl p-4 hover:bg-accent/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:min-h-11 [&::-webkit-details-marker]:hidden">
        <span className="text-sm font-semibold">{title}</span>
        <span className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate">
            {count}
            {top && top.minor > 0 && t("sales.top", { name: top.name, amount: formatMoney(top.minor) })}
          </span>
          <ChevronDown aria-hidden className="h-4 w-4 shrink-0 transition-transform group-open:rotate-180" />
        </span>
      </summary>
      <ul className="space-y-2 border-t border-border p-4">
        {items.map((i) => (
          <li key={i.name} className="grid gap-1">
            <div className="flex justify-between gap-3 text-sm">
              <span className="truncate">{i.name}</span>
              <span className="tabular-nums whitespace-nowrap">
                {formatMoney(i.minor)}
                <span className="text-muted-foreground text-xs ml-2">
                  ×{i.count}
                </span>
              </span>
            </div>
            {/* One scale across the list, so the bars are comparable. */}
            <div className="h-1 rounded-full bg-muted overflow-hidden">
              <div
                className="h-full bg-tea-green-300/70"
                style={{ width: `${(i.minor / max) * 100}%` }}
              />
            </div>
          </li>
        ))}
      </ul>
    </details>
  );
}
