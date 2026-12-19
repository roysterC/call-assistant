"use client";

/**
 * Getting started, at the top of the diary: the next steps the onboarding
 * finished screen gave, kept where they can be found again. Folded, it is one
 * row (how many are done, the next one, and on a wide screen its button), so
 * the diary keeps its room; opened, every step with its own action. Steps
 * tick themselves as the salon changes (src/lib/getting-started.ts). Hidden
 * with ✕, it waits under the bell while anything is left; once everything is
 * ticked it is gone for good.
 */

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Globe,
  Loader2,
  PhoneCall,
  Smartphone,
  Users,
  X,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useIsPhone } from "@/lib/use-is-phone";
import { useT } from "@/components/providers/language-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { apiFetch } from "@/lib/api-fetch";
import { cn } from "@/lib/utils";
import type { GettingStarted as Data, StepKey } from "@/lib/getting-started";

/** Said when the card changes, so the bell's line follows (and the bell's "Show" brings the card back). */
export const GETTING_STARTED_CHANGED = "kikai:getting-started";

/**
 * Focus to the card: from the bell's "Show on the diary" and from Undo. Kept
 * for a moment so a card about to appear (on the diary's next page) takes it;
 * a card already on screen hears FOCUS_EVENT. Older than a few seconds, it is
 * stale and ignored, so it never steals focus on a later visit.
 */
const FOCUS_KEY = "kikai:getting-started-focus";
const FOCUS_EVENT = "kikai:getting-started-focus";
export function focusGettingStarted() {
  try {
    sessionStorage.setItem(FOCUS_KEY, String(Date.now()));
  } catch {
    // Not kept: the card on screen still hears the event.
  }
  window.dispatchEvent(new Event(FOCUS_EVENT));
}
function takeFocusRequest(): boolean {
  try {
    const at = Number(sessionStorage.getItem(FOCUS_KEY));
    sessionStorage.removeItem(FOCUS_KEY);
    return Date.now() - at < 5000;
  } catch {
    return false;
  }
}

/** Kikai opened from a phone's home screen. */
function installedPhone(): boolean {
  return (
    window.matchMedia("(pointer: coarse)").matches &&
    (window.matchMedia("(display-mode: standalone)").matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true)
  );
}

function tell(data: Data | null) {
  window.dispatchEvent(
    new CustomEvent(GETTING_STARTED_CHANGED, { detail: data }),
  );
}

/** Saved, and told to every copy of the card; undefined when it could not be saved. */
export async function setGettingStarted(
  body: Record<string, unknown>,
): Promise<Data | null | undefined> {
  let data: Data | null;
  try {
    const res = await apiFetch("/api/getting-started", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) return undefined;
    data = ((await res.json()) as { gettingStarted: Data | null })
      .gettingStarted;
  } catch {
    return undefined;
  }
  tell(data);
  return data;
}

/** The steps read again (after a change made elsewhere, such as the page put live), and told to every copy. */
export async function refreshGettingStarted(): Promise<Data | null | undefined> {
  try {
    const res = await apiFetch("/api/getting-started");
    if (!res.ok) return undefined;
    const data = ((await res.json()) as { gettingStarted: Data | null }).gettingStarted;
    tell(data);
    return data;
  } catch {
    // Left as it shows: the next visit reads it again.
    return undefined;
  }
}

/** The card's steps, kept fresh when another part of the page changes them. */
export function useGettingStarted() {
  const [data, setData] = useState<Data | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    // Only the newest read counts, and none started before a change was made
    // (a ✕ just pressed): an older answer is dropped rather than undoing it.
    let stamp = 0;
    let tries = 0;
    const load = () => {
      const at = ++stamp;
      return (
        apiFetch("/api/getting-started")
          .then((res) =>
            res.ok
              ? (res.json() as Promise<{ gettingStarted: Data | null }>)
              : Promise.reject(new Error("load")),
          )
          .then((body) => live && at === stamp && setData(body.gettingStarted))
          // The card is a help, not something to stop the page for: one more
          // try a little later, then it waits for the next visit.
          .catch(() => {
            if (live && at === stamp && tries++ === 0)
              setTimeout(() => live && void load(), 4000);
          })
      );
    };
    void load();
    const changed = (e: Event) => {
      stamp++;
      setData((e as CustomEvent<Data | null>).detail);
    };
    // Back from Settings in another tab: what was done there ticks here.
    const shown = () => document.visibilityState === "visible" && void load();
    window.addEventListener(GETTING_STARTED_CHANGED, changed);
    document.addEventListener("visibilitychange", shown);
    return () => {
      live = false;
      window.removeEventListener(GETTING_STARTED_CHANGED, changed);
      document.removeEventListener("visibilitychange", shown);
    };
  }, []);
  return data;
}

const ICON: Record<StepKey, typeof Globe> = {
  booking: Globe,
  phone: Smartphone,
  team: Users,
  line: PhoneCall,
  share: Globe,
};

/** Where focus goes once the card is hidden: the diary's own title (a phone's date button). */
function focusDiary() {
  const target = [
    ...document.querySelectorAll<HTMLElement>(
      "main h1, main [data-diary-title]",
    ),
  ].find((el) => el.offsetParent !== null);
  if (!target) return;
  if (target.tagName === "H1") target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

export function GettingStartedCard({ className }: { className?: string }) {
  const { t } = useT();
  const { notify } = useDialogs();
  const data = useGettingStarted();
  // Folded on each visit: opened, it takes room the diary needs on a laptop.
  const [open, setOpen] = useState(false);
  const phone = useIsPhone();
  const [sheet, setSheet] = useState(false);
  const [how, setHow] = useState(false);
  const [ticking, setTicking] = useState(false);
  const [turning, setTurning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const titleId = useId();
  const bodyId = useId();
  // The card's first thing to focus: its toggle, or the title of a one-step card.
  const toggle = useRef<HTMLElement | null>(null);
  const sheetTitle = useRef<HTMLHeadingElement>(null);
  const howTitle = useRef<HTMLHeadingElement>(null);


  // Opened from the home screen: Kikai is on this phone, so that step is done.
  const phoneLeft = Boolean(
    data?.steps.some((s) => s.key === "phone" && !s.done),
  );
  useEffect(() => {
    if (phoneLeft && installedPhone()) void setGettingStarted({ phone: true });
  }, [phoneLeft]);

  // Asked for focus (the bell's Show, Undo): taken when the card is on
  // screen; a request for a card that never shows lapses (takeFocusRequest).
  // Not taken while the card is not on screen: it may be about to come back.
  const shown = Boolean(
    data && !data.hidden && data.steps.some((s) => !s.done),
  );
  useEffect(() => {
    if (!shown) return;
    const go = () => {
      if (takeFocusRequest())
        requestAnimationFrame(() => toggle.current?.focus());
    };
    go();
    window.addEventListener(FOCUS_EVENT, go);
    return () => window.removeEventListener(FOCUS_EVENT, go);
  }, [shown]);

  if (!data || data.hidden) return null;
  // On a phone's home screen, the phone step is about to tick itself: not drawn for a moment first.
  if (
    phoneLeft &&
    data.steps.filter((s) => !s.done).length === 1 &&
    installedPhone()
  )
    return null;
  const steps = data.steps;
  const left = steps.filter((s) => !s.done);
  if (left.length === 0) return null;
  const done = steps.length - left.length;
  const next = left[0];
  // One step (staff): the row is the step, with no count and nothing to open on a wide screen.
  const single = steps.length === 1;
  const url = data.url?.startsWith("/")
    ? `${window.location.origin}${data.url}`
    : data.url;

  async function putLive() {
    if (turning) return;
    setTurning(true);
    setFailed(false);
    try {
      const res = await apiFetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onlineBookingEnabled: true }),
      });
      if (!res.ok) throw new Error("settings");
      // Ticked here and in the bell, with the next step to the front. Said in
      // a toast (seen, and read out, even when this was the last step and the
      // card goes); focus on to the card, or the diary if nothing is left.
      const fresh = await refreshGettingStarted();
      notify(t("gs.booking.done"), "success");
      refocus(fresh === undefined || Boolean(fresh?.steps.some((s) => !s.done)));
    } catch {
      setFailed(true);
    } finally {
      setTurning(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
      if (steps.some((s) => s.key === "share" && !s.done))
        void setGettingStarted({ linkCopied: true });
    } catch {
      // No clipboard: the address is on the card to select by hand.
    }
  }

  /**
   * After a step's button went with its step: to the sheet's title if the
   * sheet is open, else the card's toggle, or the diary if nothing is left.
   */
  function refocus(more: boolean) {
    requestAnimationFrame(() => {
      if (!more) return focusDiary();
      (sheet ? sheetTitle.current : toggle.current)?.focus();
    });
  }

  async function tickPhone() {
    if (ticking) return;
    setTicking(true);
    const saved = await setGettingStarted({ phone: true });
    setTicking(false);
    if (saved === undefined) return notify(t("gs.saveFailed"), "error");
    setHow(false);
    // The button that opened this is gone with the step.
    refocus(Boolean(saved && !saved.hidden && saved.steps.some((s) => !s.done)));
  }

  /** "It's just me": nobody else to add, so the team step is done. */
  async function justMe() {
    if (ticking) return;
    setTicking(true);
    const saved = await setGettingStarted({ justMe: true });
    setTicking(false);
    if (saved === undefined) return notify(t("gs.saveFailed"), "error");
    refocus(Boolean(saved && !saved.hidden && saved.steps.some((s) => !s.done)));
  }

  async function hide() {
    const was = data;
    // Hidden at once, here and in the bell (as a change, so no read in flight undoes it).
    if (was) tell({ ...was, hidden: true });
    setSheet(false);
    focusDiary();
    const saved = await setGettingStarted({ hidden: true });
    if (saved === undefined) {
      if (was) tell(was);
      notify(t("gs.saveFailed"), "error");
      return;
    }
    notify(t("gs.hidden"), "success", {
      label: t("menu.undo"),
      // Back, with focus on it again.
      onClick: () => {
        focusGettingStarted();
        void setGettingStarted({ hidden: false });
      },
    });
  }

  const btn = "h-8 phone:h-11";
  // Outlined in the folded row: New booking stays the page's one filled button.
  const fill = (folded: boolean) =>
    (folded ? "outline" : "default") as "outline" | "default";
  // (buttonVariants' own className goes before its base: merged after, so the outline's border shows.)
  const outlineLink = cn(buttonVariants({ variant: "outline" }), btn);

  /** Each step: what it says, and what can be done about it. */
  function step(
    key: StepKey,
    isDone: boolean,
    folded = false,
  ): { title: string; hint: React.ReactNode; action?: React.ReactNode } {
    switch (key) {
      case "booking":
        return isDone
          ? {
              title: t("gs.booking.done"),
              hint: <span className="[overflow-wrap:anywhere]">{url}</span>,
              action: url && (
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className={btn}
                    onClick={copy}
                  >
                    {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                    {copied ? t("online.copied") : t("online.copy")}
                  </Button>
                  <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className={outlineLink}
                  >
                    {t("online.open")}
                    <ExternalLink aria-hidden />
                  </a>
                </div>
              ),
            }
          : {
              title: t("gs.booking.title"),
              hint: t("gs.booking.hint"),
              action: (
                <Button
                  type="button"
                  variant={fill(folded)}
                  className={btn}
                  onClick={putLive}
                  aria-disabled={turning || undefined}
                >
                  {turning && <Loader2 className="animate-spin" aria-hidden />}
                  {t("done.bookingOn")}
                </Button>
              ),
            };
      case "phone":
        return isDone
          ? { title: t("gs.phone.done"), hint: t("gs.phone.doneHint") }
          : {
              title: t("done.phone"),
              hint: t("gs.phone.hint"),
              action: (
                <Button
                  type="button"
                  variant="outline"
                  className={btn}
                  onClick={() => setHow(true)}
                  aria-haspopup="dialog"
                >
                  {t("gs.phone.how")}
                </Button>
              ),
            };
      case "team":
        return isDone
          ? { title: t("gs.team.done"), hint: t("gs.team.doneHint") }
          : {
              title: t("gs.team.title"),
              hint: t("gs.team.hint"),
              action: (
                <div className="flex flex-wrap gap-2">
                  <Link href="/settings#team" className={outlineLink}>
                    {t("gs.team.action")}
                  </Link>
                  <Button type="button" variant="ghost" className={btn} onClick={() => void justMe()} aria-disabled={ticking || undefined}>
                    {t("gs.team.justMe")}
                  </Button>
                </div>
              ),
            };
      case "line":
        return isDone
          ? { title: t("gs.line.done"), hint: t("gs.line.doneHint") }
          : {
              title: t("gs.line.title"),
              hint: t("done.lineHint"),
              action: (
                <Link href="/settings#ai-tools" className={outlineLink}>
                  {t("gs.line.action")}
                </Link>
              ),
            };
      case "share":
        return isDone
          ? {
              title: t("gs.share.done"),
              hint: <span className="[overflow-wrap:anywhere]">{url}</span>,
            }
          : {
              title: t("gs.share.title"),
              hint: <span className="[overflow-wrap:anywhere]">{url}</span>,
              action: (
                <Button
                  type="button"
                  variant="outline"
                  className={btn}
                  onClick={copy}
                >
                  {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
                  {copied ? t("online.copied") : t("online.copy")}
                </Button>
              ),
            };
    }
  }

  const nextStep = step(next.key, false, true);
  const count = t("gs.count", { done, n: steps.length });
  // Said where it is seen, folded or open: the page could not be put live.
  // Folded, the short form (the row has no room for the way round it).
  const failure = (short: boolean) =>
    failed &&
    next.key === "booking" && (
      // Said once: by the sheet's step while the sheet is open, else here.
      <span
        role={short && sheet ? undefined : "alert"}
        className="font-medium text-destructive"
        title={short ? t("done.bookingFailed") : undefined}
      >
        {short ? t("gs.booking.failedShort") : t("done.bookingFailed")}
      </span>
    );
  // Opened inline on a wide screen; on a phone, in a sheet over the diary,
  // which has no room to give (it does not scroll as a page).
  const expanded = !phone && !single && open;

  const list = (
    <ol
      id={bodyId}
      className={cn(
        "grid",
        phone ? "" : "auto-cols-fr grid-flow-col border-t border-border",
      )}
    >
      {steps.map((s) => {
        const Icon = ICON[s.key];
        const { title, hint, action } = step(s.key, s.done);
        return (
          <li
            key={s.key}
            className={cn(
              "flex gap-3",
              phone
                ? "border-b border-border py-4 last:border-b-0"
                : "flex-col gap-2 border-l border-border p-4 first:border-l-0",
            )}
          >
            <span
              className={cn(
                "flex h-7 w-7 shrink-0 items-center justify-center rounded-full",
                s.done
                  ? "bg-primary text-primary-foreground"
                  : "bg-tea-green-800 text-tea-green-200",
              )}
            >
              {s.done ? (
                <Check className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              ) : (
                <Icon className="h-[15px] w-[15px]" aria-hidden />
              )}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              <div>
                <p
                  className={cn(
                    "text-sm font-semibold",
                    s.done && "text-muted-foreground",
                  )}
                >
                  {title}
                  {s.done && (
                    <span className="sr-only">: {t("gs.doneSr")}</span>
                  )}
                </p>
                <div className="mt-0.5 text-[13px] leading-5 text-muted-foreground">
                  {(s.key === "booking" && !s.done && failure(false)) || hint}
                </div>
              </div>
              {action && <div className={phone ? "" : "mt-auto"}>{action}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );

  const heading = (
    <span className="flex items-baseline gap-2">
      {/* One step: the row names it (the count would only say "0 of 1"). */}
      <span id={titleId} className="truncate font-heading text-[15px] font-semibold">
        {single ? nextStep.title : t("gs.title")}
      </span>
      {!single && (
        <span className="whitespace-nowrap text-[13px] text-muted-foreground tabular-nums">
          {count}
        </span>
      )}
    </span>
  );

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "shrink-0 rounded-xl bg-card shadow-surface ring-1 ring-border",
        className,
      )}
    >
      <div
        className={cn(
          "flex items-center",
          phone ? "gap-1 p-0.5 [@media(max-height:599px)]:p-0" : "gap-3 py-2 pl-2 pr-2",
        )}
      >
        {!phone && single ? (
          // One step on a wide screen: nothing to open.
          <span
            ref={(el) => {
              toggle.current = el;
            }}
            tabIndex={-1}
            className="flex min-h-10 items-center rounded-[16px] px-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {heading}
          </span>
        ) : (
          // The title side opens the steps: a full tap on a phone.
          <button
            ref={(el) => {
              toggle.current = el;
            }}
            type="button"
            {...(phone
              ? { "aria-haspopup": "dialog" as const }
              : {
                  "aria-expanded": open,
                  "aria-controls": open ? bodyId : undefined,
                })}
            onClick={() => (phone ? setSheet(true) : setOpen(!open))}
            className={cn(
              "group flex min-w-0 items-center gap-3 rounded-[16px] px-2.5 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              phone ? "min-h-11 flex-1 py-1" : "min-h-10",
            )}
          >
            <span className="min-w-0">
              {heading}
              {/* A phone tall enough for it: the next step under the title. What went wrong shows on any phone. */}
              {phone && (
                <span className={cn("block truncate text-[13px] text-muted-foreground", !failed && "[@media(max-height:699px)]:hidden")}>
                  {failure(true) || (single ? nextStep.hint : t("gs.next", { step: nextStep.title }))}
                </span>
              )}
            </span>
            {phone ? (
              <ChevronRight
                className="ml-auto h-4 w-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                aria-hidden
              />
            ) : (
              <ChevronDown
                className={cn(
                  "h-4 w-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:text-foreground",
                  open && "rotate-180",
                )}
                aria-hidden
              />
            )}
          </button>
        )}

        {/* Folded on a wide screen: the next step and its button, on the same line. */}
        {!phone && !expanded && (
          <div className="flex min-w-0 flex-1 items-center justify-end gap-3">
            <span className="min-w-0 truncate text-sm">
              {failure(true) ||
                // One step: its title is the row's, so its hint here.
                (single ? (
                  <span className="text-muted-foreground">{nextStep.hint}</span>
                ) : (
                  <>
                    <span className="text-muted-foreground">{t("gs.nextLabel")} </span>
                    <span className="font-medium">{nextStep.title}</span>
                  </>
                ))}
            </span>
            <div className="shrink-0 [&_a]:whitespace-nowrap [&_button]:whitespace-nowrap">
              {nextStep.action}
            </div>
          </div>
        )}
        {expanded && <div className="flex-1" />}

        <button
          type="button"
          onClick={() => void hide()}
          aria-label={t("gs.hide")}
          title={t("gs.hide")}
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-tea-green-900 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            phone ? "h-11 w-11" : "h-9 w-9",
          )}
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>

      {expanded && list}

      {phone && (
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetContent
            side="bottom"
            // The title first, not Put it live: opening the steps publishes nothing.
            initialFocus={sheetTitle}
            className="max-h-[88dvh] gap-0 overflow-y-auto rounded-t-3xl bg-card px-[18px] pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
            <div
              className="mx-auto mb-2.5 h-1.5 w-10 rounded-full bg-tea-green-700"
              aria-hidden="true"
            />
            <SheetTitle
              ref={sheetTitle}
              tabIndex={-1}
              className="pr-12 font-heading text-xl font-semibold outline-none"
            >
              {single ? nextStep.title : t("gs.title")}
              {!single && (
                <>
                  <span className="sr-only">, </span>
                  <span className="ml-2 text-base font-semibold text-muted-foreground tabular-nums">
                    {count}
                  </span>
                </>
              )}
            </SheetTitle>
            {list}
          </SheetContent>
        </Sheet>
      )}

      {/* How to add Kikai to a phone: read, then said done, so a second press never ticks it unread. */}
      <Dialog open={how} onOpenChange={setHow}>
        <DialogContent dimNested initialFocus={howTitle} className="sm:max-w-md">
          <DialogTitle ref={howTitle} tabIndex={-1} className="font-heading text-lg font-semibold outline-none">
            {t("done.phone")}
          </DialogTitle>
          <div className="space-y-2.5 text-sm">
            {how && !window.matchMedia("(pointer: coarse)").matches && (
              <p className="text-muted-foreground">
                {t("done.phoneAt", { address: window.location.host })}
              </p>
            )}
            <p>{t("done.phoneIos")}</p>
            <p>{t("done.phoneAndroid")}</p>
          </div>
          <Button
            type="button"
            className="h-11 w-full"
            onClick={() => void tickPhone()}
            aria-disabled={ticking || undefined}
          >
            {ticking ? (
              <Loader2 className="animate-spin" aria-hidden />
            ) : (
              <Check aria-hidden />
            )}
            {t("gs.phone.added")}
          </Button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
