"use client";

/**
 * Pop-ups in the corner for the receptionist's new bookings. Each stays until
 * the person closes it or opens the booking: nothing times out, so a booking
 * taken while they were with a client is still there when they look up.
 * Closing one only hides it here; it stays in the bell until opened or
 * marked seen there.
 *
 * Bottom right, above the assistant's button (main-wrapper). On a phone, one
 * slim row above the tab bar (the newest, with View and close) and the count
 * under it, so the page underneath stays usable.
 */

import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CalendarPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { apiFetch, withAsOrg } from "@/lib/api-fetch";
import { openQuote } from "@/components/notifications/quote-alerts";
import { onServiceWorkerMessage } from "@/lib/push-client";
import { NEW_BOOKING } from "@/lib/service-colours";
import { hideNotice, noticesChanged, useBookingNotices, type BookingNotice } from "@/lib/use-booking-notices";
import { useT } from "@/components/providers/language-provider";
import { INTL_LOCALE, dateClockTime, type Clock, type Lang, type Translate } from "@/lib/i18n";

/** Asks an open diary to show a booking: `detail` is { date, id }. */
export const OPEN_BOOKING = "kikai:open-booking";

export function when(iso: string, timeZone: string, lang: Lang, clock: Clock): string {
  return dateClockTime(new Date(iso), clock, timeZone, INTL_LOCALE[lang]);
}

export function ago(iso: string, t: Translate): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (mins < 1) return t("alerts.justNow");
  if (mins < 60) return t("alerts.minAgo", { n: mins });
  const hours = Math.round(mins / 60);
  if (hours < 24) return t(hours === 1 ? "alerts.hourAgo" : "alerts.hoursAgo", { n: hours });
  const days = Math.round(hours / 24);
  return t(days === 1 ? "alerts.dayAgo" : "alerts.daysAgo", { n: days });
}

function dateIn(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone });
}

export function BookingAlerts() {
  const { notices, total, timeZone } = useBookingNotices(true);
  const { t, lang, clock } = useT();
  const router = useRouter();
  const pathname = usePathname();

  /** The diary, on the booking's day, with it open. */
  function openBooking(date: string, id: string) {
    if (pathname?.startsWith("/calendar")) {
      window.dispatchEvent(new CustomEvent(OPEN_BOOKING, { detail: { date, id } }));
    } else {
      router.push(withAsOrg(`/calendar?date=${date}&booking=${encodeURIComponent(id)}`));
    }
  }

  // A push notification tapped while the CRM is open in this browser.
  useEffect(() => {
    return onServiceWorkerMessage((msg) => {
      if (msg.type !== "open-booking" || !msg.url) return;
      const url = new URL(msg.url, window.location.origin);
      const date = url.searchParams.get("date");
      const id = url.searchParams.get("booking");
      // The diary marks it seen as it opens it.
      const c = url.searchParams.get("c");
      const ch = url.searchParams.get("ch");
      if (date && id) {
        openBooking(date, id);
      } else if (url.pathname === "/conversations" && c && ch) {
        openQuote(ch, c, pathname, router.push);
      } else {
        router.push(url.pathname + url.search);
      }
    });
    // openBooking reads the current path each time it runs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const region = useRef<HTMLElement>(null);

  /**
   * Off the screen here; still in the bell. Focus goes to the next pop-up's
   * View, or back to the page, rather than nowhere.
   */
  function close(id: string | "all") {
    const next = id === "all" ? undefined : notices.find((n) => n.id !== id);
    hideNotice(id);
    // Look again, so an older one comes up into the place it left.
    noticesChanged();
    requestAnimationFrame(() => {
      // The phone's View or the desktop's, whichever is on screen.
      const target = next && [...(region.current?.querySelectorAll<HTMLElement>(`[data-view="${next.id}"]`) ?? [])].find((el) => el.offsetParent !== null);
      if (target) target.focus();
      else document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true });
    });
  }

  async function view(n: BookingNotice) {
    hideNotice(n.id);
    openBooking(dateIn(n.startsAt, timeZone), n.appointmentId);
    await apiFetch("/api/booking-notices", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "seen", appointmentId: n.appointmentId }),
    }).catch(() => {});
    noticesChanged();
  }

  const more = total - notices.length;

  // Always there, even empty: a live region that appears with its words
  // already in it is often not read out.
  return (
    <section
      ref={region}
      aria-label={t("alerts.region")}
      aria-live="polite"
      className="flex flex-col gap-2"
      data-testid="booking-alerts"
    >
      {notices.map((n, i) => (
        <article
          key={n.id}
          className={cn(
            "rounded-xl border-[1.5px] bg-card px-2.5 py-2 shadow-raised animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none md:p-3",
            // A phone shows the newest only; the rest are counted below it.
            i > 0 && "hidden md:block"
          )}
          style={{ borderColor: NEW_BOOKING.border }}
        >
          <div className="flex items-center gap-2 md:items-start">
            <CalendarPlus className="h-4 w-4 shrink-0 md:mt-0.5" style={{ color: NEW_BOOKING.border }} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="hidden text-xs font-semibold text-muted-foreground md:block">
                {t("alerts.newBooking", { ago: ago(n.createdAt, t) })}
              </p>
              <p className="truncate text-sm font-semibold md:mt-0.5 md:text-base">{n.clientName}</p>
              <p className="hidden truncate text-sm md:block">{n.serviceText}</p>
              <p className="truncate text-xs text-muted-foreground md:whitespace-normal md:text-sm">
                {t("alerts.withStylist", { when: when(n.startsAt, timeZone, lang, clock), stylist: n.stylistName })}
                {n.bookingNumber ? ` · #${n.bookingNumber}` : ""}
              </p>
              {n.status === "cancelled" && <p className="mt-1 text-xs font-semibold text-red-800">{t("alerts.sinceCancelled")}</p>}
              {i === 0 && total > 1 && (
                <p className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums md:hidden">
                  {t("alerts.phoneMore", { n: total - 1 })} ·
                  {/* A full 44px tap, though it reads as a link. */}
                  <button type="button" onClick={() => close("all")} className="-my-3 inline-flex min-h-11 items-center px-1 font-semibold text-primary underline-offset-2 hover:underline">
                    {t("alerts.closeAll")}
                  </button>
                </p>
              )}
            </div>
            {/* A phone's one row: View beside the text; the rest counted in it. */}
            <Button size="sm" data-view={i === 0 ? n.id : undefined} className="md:hidden phone:h-11" onClick={() => void view(n)}>
              {t("alerts.view")}
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className="phone:size-11"
              aria-label={t("alerts.closeAbout", { name: n.clientName })}
              onClick={() => close(n.id)}
            >
              <X className="h-4 w-4" />
            </Button>
          </div>
          <div className="mt-2.5 hidden gap-2 pl-6 md:flex">
            <Button size="sm" data-view={n.id} onClick={() => void view(n)}>
              {t("alerts.view")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => close(n.id)}>
              {t("alerts.close")}
            </Button>
          </div>
        </article>
      ))}
      {total > 1 && notices.length > 0 && (
        // A wider screen's count under the cards (a phone's is in its one card).
        <div className="hidden items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-raised md:flex">
          <span className="text-muted-foreground">
            {more > 0 ? t("alerts.countShown", { n: total, shown: notices.length }) : t("alerts.count", { n: total })}
          </span>
          <Button size="sm" variant="ghost" onClick={() => close("all")}>
            {t("alerts.closeAll")}
          </Button>
        </div>
      )}
    </section>
  );
}
