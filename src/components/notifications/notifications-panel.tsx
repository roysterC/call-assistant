"use client";

/**
 * The bell: everything waiting on this person (src/lib/notifications.ts) in
 * one panel, with its count. New bookings, callbacks waiting and quotes
 * waiting for a price, each opening where it is dealt with; a switch for the
 * chime on this device. NotificationsRuntime keeps the count in the browser
 * tab's title and on the app's icon.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell, CalendarPlus, Images, ListChecks, PhoneCall, RotateCw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { apiFetch, withAsOrg } from "@/lib/api-fetch";
import { pushState, type PushState } from "@/lib/push-client";
import { notificationsChanged, useNotifications, useNotificationSound } from "@/lib/use-notifications";
import { noticesChanged } from "@/lib/use-booking-notices";
import { ago, when } from "@/components/notifications/booking-alerts";
import { useT } from "@/components/providers/language-provider";
import type { NotificationItem, NotificationKind } from "@/lib/notifications";
import { NEW_BOOKING } from "@/lib/service-colours";
import { Skeleton } from "@/components/ui/skeleton";
import { focusGettingStarted, setGettingStarted, useGettingStarted } from "@/components/calendar/getting-started";
import { DIARY } from "@/lib/navigation";

/** "99+" past 99. */
function countText(n: number): string {
  return n > 99 ? "99+" : String(n);
}

/**
 * The bell, as a row of the menu (`rail`: folded to its icon) or a button in
 * a phone's header. Opens the panel.
 */
/**
 * The bell: a row in the wide screen's menu, or an icon on the phone diary's
 * date line ("bar").
 */
export function NotificationsBell({ variant, collapsed = false }: { variant: "menu" | "bar"; collapsed?: boolean }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const { total } = useNotifications(true);
  const label = t("notif.title");
  const aria = total ? t("nav.waiting", { label, n: total }) : label;

  return (
    <>
      {variant === "menu" ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          title={collapsed ? label : undefined}
          aria-label={aria}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="group relative flex h-[52px] w-full items-center gap-3 rounded-[14px] px-[17px] text-[15px] font-semibold whitespace-nowrap text-sidebar-strong transition-colors hover:bg-sidebar-hover"
        >
          <span className="relative shrink-0">
            <Bell className="h-[22px] w-[22px] text-sidebar-icon" strokeWidth={2} />
            {total > 0 && collapsed && (
              <span aria-hidden className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-light-bronze-500 ring-2 ring-sidebar" />
            )}
          </span>
          <span className={collapsed ? "hidden" : ""}>{label}</span>
          {total > 0 && !collapsed && (
            <span
              aria-hidden
              className="ml-auto h-5 min-w-5 rounded-full bg-light-bronze-500 px-1.5 text-center text-xs leading-5 font-bold text-light-bronze-100 tabular-nums"
            >
              {countText(total)}
            </span>
          )}
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={aria}
          aria-haspopup="dialog"
          aria-expanded={open}
          className="relative flex h-11 w-10 shrink-0 items-center justify-center rounded-full text-foreground transition-colors active:bg-accent"
        >
          <Bell className="h-5 w-5" strokeWidth={1.75} />
          {total > 0 && (
            <span
              aria-hidden
              className="absolute top-0.5 -right-1 h-5 min-w-5 rounded-full bg-light-bronze-500 px-1 text-center text-xs leading-5 font-bold text-light-bronze-100 tabular-nums ring-2 ring-background"
            >
              {countText(total)}
            </span>
          )}
        </button>
      )}
      <NotificationsPanel open={open} onOpenChange={setOpen} />
    </>
  );
}

const SECTIONS: Array<{ kind: NotificationKind; titleKey: "notif.bookings" | "notif.callbacks" | "notif.quotes"; page: string }> = [
  { kind: "booking", titleKey: "notif.bookings", page: "/calendar" },
  { kind: "callback", titleKey: "notif.callbacks", page: "/callbacks" },
  { kind: "quote", titleKey: "notif.quotes", page: "/conversations" },
];

function NotificationsPanel({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useT();
  const n = useNotifications(true);
  const [sound, setSound] = useNotificationSound();
  const [alerts, setAlerts] = useState<PushState | null>(null);
  const pathname = usePathname();
  const { notify } = useDialogs();
  // Where focus starts: the title, not the first button (which was "Mark all seen").
  const title = useRef<HTMLHeadingElement>(null);
  // Closed by "Show on the diary": the card takes focus once the panel is gone.
  const toCard = useRef(false);
  // Try again pressed, and not answered yet; and how many failures so far.
  const [retrying, setRetrying] = useState(false);
  const [failures, setFailures] = useState(0);
  const [lastSeen, setLastSeen] = useState(n);
  if (lastSeen !== n) {
    // A new answer from the store: the retry is over, and a failure counted.
    setLastSeen(n);
    setRetrying(false);
    // Counted (and read out again) only as it starts failing, or after a Try again: not every poll.
    if (n.failed && (!lastSeen.failed || retrying)) setFailures((f) => f + 1);
  }

  // Whether this device gets them when the CRM is closed: said once it is known.
  useEffect(() => {
    if (!open) return;
    let live = true;
    pushState()
      .then((s) => live && setAlerts(s))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [open]);

  // Going somewhere from the panel closes it.
  useEffect(() => {
    onOpenChange(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only on a change of page
  }, [pathname]);

  async function markBookingsSeen() {
    const res = await apiFetch("/api/booking-notices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "dismiss" }),
    }).catch(() => null);
    if (!res?.ok) notify(t("notif.markFailed"));
    noticesChanged();
    notificationsChanged();
  }

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      onOpenChangeComplete={(isOpen) => {
        if (isOpen || !toCard.current) return;
        toCard.current = false;
        focusGettingStarted();
      }}
    >
      {/* The whole width on a phone; a column beside the page on a wider screen. */}
      <SheetContent
        side="right"
        initialFocus={title}
        className="gap-0 bg-background data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <div className="border-b border-border px-5 pt-5 pb-4 pr-14">
          <SheetTitle ref={title} tabIndex={-1} className="font-heading text-xl font-semibold outline-none">
            {t("notif.title")}
            {n.total > 0 && (
              <>
                <span className="sr-only">, </span>
                <span className="ml-2 text-base font-semibold text-muted-foreground tabular-nums">{n.total}</span>
              </>
            )}
          </SheetTitle>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          <GettingStartedRow
            onGo={() => {
              toCard.current = true;
              onOpenChange(false);
            }}
            onStopped={() => title.current?.focus()}
          />
          {/* Not heard back yet: rows to come, said once. */}
          {!n.loaded && !n.failed && (
            <div role="status">
              <span className="sr-only">{t("notif.loading")}</span>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="mb-2 h-16 rounded-xl" />
              ))}
            </div>
          )}
          {/* Could not look: say so (over anything older still showing), and offer again. */}
          {n.failed && (
            // A new key per failure, so a second one is read out again.
            <div key={failures} role="alert" className={cn("flex flex-col items-center gap-3 text-center", n.loaded ? "mb-4 rounded-xl bg-muted px-4 py-3" : "py-16")}>
              <p className="text-sm font-medium">{n.loaded ? t("notif.refreshFailed") : t("notif.loadFailed")}</p>
              <Button
                variant="outline"
                className="phone:h-11"
                disabled={retrying}
                onClick={() => {
                  setRetrying(true);
                  notificationsChanged();
                }}
              >
                <RotateCw aria-hidden="true" className={cn(retrying && "animate-spin motion-reduce:animate-none")} />
                {t("notif.tryAgain")}
              </Button>
            </div>
          )}
          {n.loaded && !n.failed && n.total === 0 && (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-muted">
                <Bell className="h-5 w-5 text-muted-foreground" />
              </span>
              <p className="text-sm text-muted-foreground">{t("notif.allClear")}</p>
            </div>
          )}

          {SECTIONS.map(({ kind, titleKey, page }) => {
            const count = n.counts[kind];
            if (count === 0) return null;
            const items = n.items.filter((i) => i.kind === kind);
            const more = count - items.length;
            return (
              <section key={kind} aria-labelledby={`notif-${kind}`} className="mb-6 last:mb-0">
                <div className="mb-2 flex items-center gap-2">
                  <h3 id={`notif-${kind}`} className="flex-1 text-sm font-semibold">
                    {t(titleKey)} <span className="font-medium text-muted-foreground tabular-nums">· {count}</span>
                  </h3>
                  {kind === "booking" && (
                    <button type="button" onClick={() => void markBookingsSeen()} className={LINK}>
                      {t("notif.markSeen")}
                    </button>
                  )}
                  {kind === "callback" && (
                    <Link href={withAsOrg(page)} className={LINK}>
                      {t("notif.allCallbacks")}
                    </Link>
                  )}
                </div>
                <ul className="flex flex-col gap-1.5">
                  {items.map((item) => (
                    <li key={item.key}>
                      <Row item={item} timeZone={n.timeZone} />
                    </li>
                  ))}
                </ul>
                {more > 0 && (
                  <Link href={withAsOrg(page)} className={cn(LINK, "mt-1.5 px-3")}>
                    {t("notif.more", { n: more })}
                  </Link>
                )}
              </section>
            );
          })}
        </div>

        <div className="space-y-3 border-t border-border px-5 py-4">
          <label className="flex cursor-pointer items-center gap-3">
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{t("notif.sound")}</span>
              <span className="block text-xs text-muted-foreground">{t("notif.soundHint")}</span>
            </span>
            <input
              type="checkbox"
              role="switch"
              checked={sound}
              onChange={(e) => setSound(e.target.checked)}
              className="peer sr-only"
            />
            <span
              aria-hidden
              // Off has an outline as well as a fill, so it can be seen (3:1) on the panel.
              className="relative h-6 w-11 shrink-0 rounded-full bg-muted ring-1 ring-inset ring-muted-foreground transition-colors peer-checked:ring-primary peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring after:absolute after:top-0.5 after:left-0.5 after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-transform peer-checked:after:translate-x-5"
            />
          </label>
          {alerts && alerts !== "on" && alerts !== "unsupported" && (
            <p className="text-xs text-muted-foreground">
              {t("notif.alertsHint")}{" "}
              <Link href={withAsOrg("/settings/account")} className={cn(LINK, "whitespace-nowrap")}>
                {t("notif.account")}
              </Link>
            </p>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * What is left of getting started, while anything is: where the diary's card
 * is found again after it was hidden. Not counted in the bell's number (it is
 * not waiting on anyone).
 */
function GettingStartedRow({ onGo, onStopped }: { onGo: () => void; onStopped: () => void }) {
  const { t } = useT();
  const { notify } = useDialogs();
  const router = useRouter();
  const gs = useGettingStarted();
  const left = gs ? gs.steps.filter((s) => !s.done).length : 0;
  if (!gs || left === 0) return null;
  async function show() {
    if (gs?.hidden && (await setGettingStarted({ hidden: false })) === undefined) {
      notify(t("gs.saveFailed"), "error");
      return;
    }
    // Focus to the card once the panel has closed (it hands focus back to
    // the bell as it goes): asked for in the panel's onOpenChangeComplete.
    onGo();
    router.push(withAsOrg(DIARY));
  }
  /** Not wanted (the page kept off, no phone line): gone for good, card and line. */
  async function stop() {
    if ((await setGettingStarted({ gone: true })) === undefined) return notify(t("gs.saveFailed"), "error");
    // The row goes with its ✕: focus stays in the panel, on its title.
    onStopped();
    notify(t("gs.stopped"), "success", {
      label: t("menu.undo"),
      // Back, and focus to the panel's title (the toast's button is gone).
      onClick: () => void setGettingStarted({ gone: false }).then(onStopped),
    });
  }
  return (
    <section aria-labelledby="notif-getting-started" className="mb-6 flex items-center gap-3 rounded-xl bg-card py-2.5 pl-3 pr-1.5 ring-1 ring-border">
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tea-green-800 text-tea-green-200">
        <ListChecks className="h-4 w-4" aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span id="notif-getting-started" className="block truncate text-sm font-semibold">
          {t("gs.bell")}
        </span>
        <span className="block text-[13px] text-muted-foreground tabular-nums">
          {left === 1 ? t("gs.bellLeft1") : t("gs.bellLeft", { n: left })}
        </span>
      </span>
      <button type="button" onClick={() => void show()} className={cn(LINK, "min-h-9 shrink-0 px-1.5")}>
        {t("gs.bellShow")}
      </button>
      <button
        type="button"
        onClick={() => void stop()}
        aria-label={t("gs.stop")}
        title={t("gs.stop")}
        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-tea-green-900 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring phone:h-11 phone:w-11"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </section>
  );
}

/** A link at the end of a section's title; a full tap on a phone. */
const LINK =
  "inline-flex items-center rounded-md text-[13px] font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring phone:min-h-11";

/**
 * A new booking in the diary's own new-booking colour; a callback in Waiting
 * Bronze (a person waiting); a quote in sage. Tints strong enough to see.
 */
const ICONS: Record<NotificationKind, { icon: typeof Bell; tone: string; style?: React.CSSProperties }> = {
  booking: { icon: CalendarPlus, tone: "", style: { background: NEW_BOOKING.fill, color: NEW_BOOKING.chip } },
  callback: { icon: PhoneCall, tone: "bg-light-bronze-800 text-light-bronze-200" },
  quote: { icon: Images, tone: "bg-tea-green-800 text-tea-green-200" },
};

function Row({ item, timeZone }: { item: NotificationItem; timeZone: string }) {
  const { t, lang, clock } = useT();
  const { icon: Icon, tone, style } = ICONS[item.kind];
  // A booking: when and with whom first (what gets cut off last), the service under it.
  const lines: string[] =
    item.kind === "booking" && item.startsAt
      ? [t("alerts.withStylist", { when: when(item.startsAt, timeZone, lang, clock), stylist: item.stylist ?? "" }), item.detail ?? ""]
      : item.kind === "quote"
        ? [
            !item.designs
              ? t("notif.wantsPrice", { channel: item.detail })
              : item.designs === 1
                ? t("notif.design", { channel: item.detail })
                : t("notif.designs", { n: item.designs, channel: item.detail }),
          ]
        : [item.detail ?? ""];
  return (
    <Link
      href={withAsOrg(item.href)}
      className="flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className={cn("mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full", tone)} style={style} aria-hidden>
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{item.name}</span>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{ago(item.at, t)}</span>
        </span>
        {lines.filter(Boolean).map((line, i) => (
          <span key={i} className={cn("block truncate text-[13px]", i === 0 && item.kind === "booking" ? "font-medium tabular-nums" : "text-muted-foreground")}>
            {line}
          </span>
        ))}
        {item.notBooked && (
          <span className="mt-1 inline-block rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-800">
            {t("notif.notBooked")}
          </span>
        )}
      </span>
    </Link>
  );
}

/**
 * The count where people see it without the CRM in front of them: "(3)" at
 * the start of the browser tab's title, and on the app's icon when it is
 * installed. Kept on through page changes, which set their own titles.
 */
export function NotificationsRuntime() {
  const { total } = useNotifications(true);
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(/^\(\d+\+?\) /, "");
      const want = total > 0 ? `(${countText(total)}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    const watch = new MutationObserver(apply);
    watch.observe(document.head, { subtree: true, childList: true, characterData: true });
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (total > 0) void nav.setAppBadge?.(total).catch(() => {});
    else void nav.clearAppBadge?.().catch(() => {});
    return () => watch.disconnect();
  }, [total]);
  return null;
}
