"use client";

/**
 * The salon's clients: searchable, and grouped by who needs attention (due
 * back, new, not seen for a while, a patch test needed), each row saying
 * what they usually have, when they were last in and what is next. Picking
 * one opens their profile beside the list (in its place on a phone or an
 * upright tablet).
 */

import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Contact, RotateCw, Search } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { ClientProfile } from "@/components/clients/client-profile";
import { apiFetch, withAsOrg } from "@/lib/api-fetch";
import { useT } from "@/components/providers/language-provider";
import { avatarColorFor, initialsFor } from "@/lib/channels";
import { INTL_LOCALE, type Clock, type Lang, type Translate } from "@/lib/i18n";
import type { VisitSummaryJson } from "@/lib/client-summary";
import { cn } from "@/lib/utils";

interface ClientRow {
  id: string;
  name: string | null;
  /** What the A–Z list is sorted by: its letters come from it too. */
  firstName: string | null;
  phone: string | null;
  email: string | null;
  patchTestAt: string | null;
  contactLead: { name: string | null; phone: string | null } | null;
  lastVisit: string | null;
  visits: number;
  nextBooking: string | null;
  summary: VisitSummaryJson | null;
  /** Made from typed details another client has (client-identity.ts). */
  possibleDuplicateOf: { id: string; name: string | null } | null;
}

const PAGE = 50;
/** A–Z dividers from this many clients: a short list reads without them. */
const AZ_FROM = 20;
const GROUPS = ["all", "due", "new", "lapsed", "patch", "duplicates"] as const;
type Group = (typeof GROUPS)[number];

function todayLocal(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The tag at the end of a row: the thing to know about them now. */
function rowTag(c: ClientRow, group: Group, t: Translate, lang: Lang, clock: Clock, timeZone: string | undefined): { text: string; tone: keyof typeof TAG_TONE } | null {
  const s = c.summary;
  if (c.possibleDuplicateOf) return { text: t("clients.tag.possibly", { name: c.possibleDuplicateOf.name ?? t("clients.anotherClient") }), tone: "check" };
  if (group === "patch") return { text: t("clients.tag.testNeeded"), tone: "test" };
  if (c.nextBooking) {
    const d = new Date(c.nextBooking);
    const text = d
      .toLocaleString(INTL_LOCALE[lang], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: clock === "12h", timeZone })
      .replace(/:00(?=\s?[ap]m)/i, "")
      .replace(/\s?([AP])M$/, (_, x: string) => `${x.toLowerCase()}m`);
    return { text, tone: "next" };
  }
  // Long gone first: "due back" months ago is better said as not seen.
  if (c.lastVisit) {
    const months = Math.floor((Date.now() - new Date(c.lastVisit).getTime()) / (30 * 86_400_000));
    if (months >= 3) return { text: t("clients.tag.notSeen", { n: months }), tone: "quiet" };
  }
  if (s?.due) {
    if (s.due.on <= todayLocal()) return { text: t("clients.tag.dueNow"), tone: "due" };
    const soon = new Date(`${s.due.on}T12:00:00Z`).toLocaleDateString(INTL_LOCALE[lang], { day: "numeric", month: "short", timeZone: "UTC" });
    return { text: t("clients.tag.dueSoon", { date: soon }), tone: "quiet" };
  }
  // Nothing to know: the row says enough.
  return null;
}

/**
 * A tint only on what wants doing (due back, a possible duplicate, a patch
 * test); a booking is good news in sage, the rest plain words.
 */
const TAG_TONE = {
  due: "bg-cornsilk-500 text-cornsilk-100 ring-1 ring-inset ring-cornsilk-400",
  check: "bg-beige-500 text-beige-100",
  test: "bg-papaya-whip-500 text-papaya-whip-100",
  next: "bg-tea-green-800 text-tea-green-100",
  quiet: "px-0 text-muted-foreground",
} as const;

/** "14 Oct", or "14 Oct 2025" for another year. */
function shortDate(iso: string, lang: Lang, timeZone: string | undefined): string {
  const d = new Date(iso);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return d.toLocaleDateString(INTL_LOCALE[lang], { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }), timeZone });
}

/** The A–Z divider a name sits under; "#" for one that starts with no letter. */
function letterOf(name: string | null, lang: Lang): string {
  const first = name?.trim().charAt(0) ?? "";
  return /\p{L}/u.test(first) ? first.toLocaleUpperCase(INTL_LOCALE[lang]) : "#";
}

export default function ClientsPage() {
  const { t, lang, clock } = useT();
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<Group>("all");
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<Record<string, number> | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  // Whether the salon offers anything needing a patch test (the group shows then).
  const [patchTests, setPatchTests] = useState(false);
  // The salon's, so a visit late in the evening is on its own day wherever this is read.
  const [timeZone, setTimeZone] = useState<string | undefined>(undefined);
  const [openId, setOpenId] = useState<string | null>(null);
  // A phone or an upright tablet shows the list or a profile; a wider screen both.
  const [phoneProfile, setPhoneProfile] = useState(false);

  // /clients?client=… (a chat's or a callback's "Open client page"): that client, open.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("client");
    if (!id) return;
    setOpenId(id);
    setPhoneProfile(true);
    window.history.replaceState(null, "", withAsOrg("/clients"));
  }, []);

  // Search as they type, once they pause.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const fetchPage = useCallback(
    async (offset: number, withCounts: boolean) => {
      const qs = new URLSearchParams({
        limit: String(PAGE),
        offset: String(offset),
        sort: group === "lapsed" ? "lastVisit" : group === "patch" ? "nextBooking" : "firstName",
        dir: group === "lapsed" ? "desc" : "asc",
        detail: "1",
      });
      if (group !== "all") qs.set("group", group);
      if (search) qs.set("q", search);
      if (withCounts) qs.set("counts", "1");
      const res = await apiFetch(`/api/clients?${qs}`);
      if (!res.ok) throw new Error();
      return (await res.json()) as { clients: ClientRow[]; total: number; counts?: Record<string, number>; patchTests?: boolean; timeZone?: string };
    },
    [search, group]
  );

  // Bumped on each load from the top, so a later page of an older search is dropped.
  const generation = useRef(0);

  /** From the top: on a new search or group, and after a change in a profile. */
  const load = useCallback(async () => {
    const mine = ++generation.current;
    setLoading(true);
    setFailed(false);
    setMoreFailed(false);
    try {
      const d = await fetchPage(0, true);
      if (mine !== generation.current) return;
      setClients(d.clients ?? []);
      setTotal(d.total ?? 0);
      if (d.counts) setCounts(d.counts);
      if (d.patchTests !== undefined) setPatchTests(d.patchTests);
      if (d.timeZone) setTimeZone(d.timeZone);
    } catch {
      if (mine === generation.current) setFailed(true);
    } finally {
      if (mine === generation.current) setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    void load();
  }, [load]);

  // The next page, as the end of the list scrolls into view.
  const more = useRef<HTMLDivElement>(null);
  const busy = useRef(false);
  const showMore = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const mine = generation.current;
    setLoadingMore(true);
    setMoreFailed(false);
    try {
      const d = await fetchPage(clients.length, false);
      if (mine !== generation.current) return;
      // Skip any already shown: a client added meanwhile moves the rest down one.
      setClients((prev) => {
        const have = new Set(prev.map((c) => c.id));
        return [...prev, ...(d.clients ?? []).filter((c) => !have.has(c.id))];
      });
      setTotal(d.total ?? 0);
    } catch {
      if (mine === generation.current) setMoreFailed(true);
    } finally {
      busy.current = false;
      setLoadingMore(false);
    }
  }, [fetchPage, clients.length]);

  const hasMore = !loading && !failed && clients.length < total;
  useEffect(() => {
    const el = more.current;
    // Watched again after each page: a list still short of the screen asks for the next.
    if (!el || !hasMore || moreFailed || loadingMore) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void showMore();
    }, { rootMargin: "0px 0px 400px 0px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, [hasMore, moreFailed, loadingMore, showMore]);

  // Back from a profile on a phone: the row that was opened, focused again.
  const backTo = useRef<string | null>(null);
  useEffect(() => {
    if (phoneProfile || !backTo.current) return;
    document.querySelector<HTMLElement>(`[data-client-row="${CSS.escape(backTo.current)}"]`)?.focus();
    backTo.current = null;
  }, [phoneProfile]);

  // On a wide screen the first in the list is open until another is picked.
  const shownId = openId ?? clients[0]?.id ?? null;

  return (
    <div className="flex h-full overflow-hidden">
      <section
        aria-label={t("clients.title")}
        className={cn(
          "w-full min-w-0 flex-col border-r border-border lg:flex lg:w-[24rem] lg:shrink-0 xl:w-[28rem] 2xl:w-[36rem]",
          phoneProfile ? "hidden" : "flex"
        )}
      >
        <div className="shrink-0 px-4 pb-3 pt-5 md:px-5">
          <h1 className="font-heading text-[1.65rem] font-semibold leading-tight tracking-tight [word-spacing:0.08em]">{t("clients.title")}</h1>
          <label className="mt-3 flex h-11 items-center gap-2 rounded-xl border border-input bg-card px-3.5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="sr-only">{t("clients.searchLabel")}</span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("clients.searchPlaceholder")}
              className="min-w-0 flex-1 bg-transparent text-base outline-none md:text-sm"
            />
          </label>
          <div role="group" aria-label={t("clients.groupsLabel")} className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-0.5 md:mx-0 md:flex-wrap md:px-0">
            {/* Possible duplicates only while there are some to check; patch
                tests only at a salon that does them, or with some to see to. */}
            {GROUPS.filter(
              (g) =>
                group === g ||
                (g === "duplicates" ? (counts?.duplicates ?? 0) > 0 : g === "patch" ? patchTests || (counts?.patch ?? 0) > 0 : true)
            ).map((g) => (
              <button
                key={g}
                type="button"
                aria-pressed={group === g}
                onClick={() => {
                  setGroup(g);
                  setOpenId(null);
                }}
                className={cn(
                  "h-8 shrink-0 rounded-full border px-3 text-[13px] font-semibold transition-colors phone:h-11 phone:px-4",
                  group === g ? "border-foreground bg-foreground text-background" : "border-tea-green-700 bg-card hover:bg-tea-green-900"
                )}
              >
                {t(`clients.group.${g}`)}
                {counts && <span className="ml-1 font-medium tabular-nums opacity-70">{counts[g] ?? 0}</span>}
              </button>
            ))}
          </div>
          {group !== "all" && <p className="mt-2 text-xs leading-snug text-muted-foreground">{t(`clients.groupHint.${group}`)}</p>}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t border-border">
          {failed ? (
            <EmptyState
              icon={Contact}
              title={t("clients.loadFailed")}
              hint={t("clients.loadFailedHint")}
              action={
                <Button variant="outline" className="phone:h-11" onClick={() => void load()}>
                  <RotateCw aria-hidden="true" />
                  {t("clients.tryAgain")}
                </Button>
              }
            />
          ) : loading ? (
            <div role="status">
              <span className="sr-only">{t("clients.loading")}</span>
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center gap-3 border-b border-border px-5 py-3" aria-hidden="true">
                  <div className="h-10 w-10 animate-pulse rounded-full bg-muted" />
                  <div className="h-9 flex-1 animate-pulse rounded-lg bg-muted" />
                </div>
              ))}
            </div>
          ) : clients.length === 0 ? (
            <EmptyState
              icon={Contact}
              title={search ? t("clients.noMatch") : group === "all" ? t("clients.none") : t("clients.groupEmpty")}
              // A group's own hint is already above the list.
              hint={search ? t("clients.noMatchHint") : group === "all" ? t("clients.noneHint") : undefined}
            />
          ) : (
            <>
              <ul>
                {clients.map((c, i) => {
                  const on = c.id === shownId;
                  const tag = rowTag(c, group, t, lang, clock, timeZone);
                  const usual = c.summary?.usual
                    ? `${c.summary.usual.service} · ${c.summary.usual.stylist}`
                    : c.phone ?? (c.contactLead ? t("clients.via", { name: c.contactLead.name ?? t("clients.anotherClient") }) : null);
                  const visit = c.lastVisit ? t("clients.lastIn", { date: shortDate(c.lastVisit, lang, timeZone) }) : t("clients.notInYet");
                  // In the A–Z list, a letter above the first name under it.
                  // (Only in a list long enough to need finding your way in.)
                  const letter = group === "all" && total >= AZ_FROM ? letterOf(c.firstName, lang) : null;
                  const newLetter = letter !== null && (i === 0 || letterOf(clients[i - 1].firstName, lang) !== letter);
                  return (
                    <Fragment key={c.id}>
                      {/* Its own item, so it stays pinned while its names scroll under it. */}
                      {newLetter && (
                        <li aria-hidden="true" className="sticky top-0 z-10 border-b border-border bg-background/95 px-4 py-1 text-xs font-semibold text-muted-foreground backdrop-blur md:px-5">
                          {letter}
                        </li>
                      )}
                      <li>
                        <button
                          type="button"
                          data-client-row={c.id}
                          onClick={() => {
                            setOpenId(c.id);
                            setPhoneProfile(true);
                            backTo.current = c.id;
                          }}
                          aria-current={on ? "true" : undefined}
                          className={cn(
                            "flex w-full items-center gap-3 border-b border-border px-4 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring md:px-5",
                            on ? "hover:bg-muted/60 lg:bg-tea-green-800 lg:hover:bg-tea-green-800" : "hover:bg-muted/60"
                          )}
                        >
                          <span className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[13px] font-bold", avatarColorFor(c.id))} aria-hidden="true">
                            {initialsFor(c.name, c.phone ?? "?")}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[0.95rem] font-semibold">{c.name ?? c.phone ?? t("clients.rowLabel")}</span>
                            {/* When they were last in first: it survives the truncation. */}
                            <span className="block truncate text-[13px] text-muted-foreground tabular-nums">
                              {visit}
                              {usual && ` · ${usual}`}
                            </span>
                          </span>
                          {tag && (
                            <span className={cn("max-w-[45%] shrink-0 truncate whitespace-nowrap rounded-full px-2 py-1 text-xs font-semibold tabular-nums", TAG_TONE[tag.tone])}>
                              {tag.text}
                            </span>
                          )}
                        </button>
                      </li>
                    </Fragment>
                  );
                })}
              </ul>
              <div ref={more} className="flex min-h-14 items-center justify-between gap-3 px-5 py-4 text-[13px] text-muted-foreground tabular-nums">
                {moreFailed ? (
                  <>
                    <span role="alert">{t("clients.moreFailed")}</span>
                    <Button variant="outline" size="sm" className="phone:h-11" onClick={() => void showMore()}>
                      <RotateCw aria-hidden="true" />
                      {t("clients.tryAgain")}
                    </Button>
                  </>
                ) : (
                  <span role={loadingMore ? "status" : undefined}>
                    {loadingMore ? t("common.loading") : t("clients.showing", { n: clients.length, total })}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      <section
        aria-label={t("client.client")}
        className={cn("min-w-0 flex-1 flex-col bg-card lg:flex", phoneProfile && shownId ? "flex" : "hidden")}
      >
        {shownId ? (
          <ClientProfile
            key={shownId}
            clientId={shownId}
            onClose={() => {
              setPhoneProfile(false);
              setOpenId(null);
            }}
            phoneOpen={phoneProfile}
            onChanged={() => void load()}
            onOpenClient={(id) => {
              setOpenId(id);
              setPhoneProfile(true);
            }}
          />
        ) : (
          !loading && !failed && <p className="m-auto text-sm text-muted-foreground">{t("clients.pickOne")}</p>
        )}
      </section>
    </div>
  );
}
