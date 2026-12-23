"use client";

/**
 * A client's deposit (src/app/(salon)/pay/[token]), in the look of the
 * salon's booking pages: what it is for, the terms, and a button to Stripe's
 * page. Back from there, it says they are booked.
 */

import { useState } from "react";
import { Calendar, Check, Info, LoaderCircle } from "lucide-react";
import { formatMoneyShort } from "@/lib/money";
import { zonedDateString } from "@/lib/business-hours";
import type { PayState, PayView } from "@/lib/deposits/payments";
import { CREAM, INK, MUTED, TEXT, displayStyle, salonFontVars } from "./fonts";
import { icsFor, longDay, timeText } from "./format";
import { usePayState } from "./use-pay-state";
import styles from "./salon.module.css";

const BUTTON = `${styles.press} inline-flex min-h-14 w-full items-center justify-center gap-2.5 rounded-full px-6 text-[1.05rem] font-semibold disabled:opacity-60`;

export function PayPage({
  token,
  view,
  justPaid,
  bookUrl,
  style,
}: {
  token: string;
  view: PayView | null;
  /** Back from Stripe's page, which only comes back here once it is paid. */
  justPaid: boolean;
  bookUrl: string | null;
  style: React.CSSProperties;
}) {
  const checking = view?.state === "awaiting" && justPaid;
  const heard = usePayState(token, checking)?.state ?? null;
  return (
    <main
      className={`${salonFontVars} ${styles.root} flex h-dvh justify-center overflow-y-auto px-5 py-10 antialiased md:items-center`}
      style={{ ...style, background: "color-mix(in srgb, var(--brand) 16%, #FFF4E8)", color: INK, fontFamily: TEXT }}
    >
      <div
        className="flex w-full max-w-[520px] flex-col gap-6 self-start rounded-[28px] border-[1.5px] p-6 md:self-auto md:p-8"
        style={{ background: CREAM, borderColor: INK }}
      >
        {view ? (
          <Shown token={token} view={view} state={heard ?? view.state} checking={checking && (heard ?? "awaiting") === "awaiting"} bookUrl={bookUrl} />
        ) : (
          <>
            <Heading>We can&rsquo;t find that</Heading>
            <p className="m-0 text-[17px] leading-relaxed">Check the link is the whole of the one you were sent, or ring the salon.</p>
          </>
        )}
      </div>
    </main>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <h1 className="m-0 text-[40px] leading-[0.95]" style={displayStyle}>
      {children}
    </h1>
  );
}

const WORDS: Record<Exclude<PayState, "awaiting" | "paid" | "saved" | "booked">, (v: PayView) => { title: string; text: string }> = {
  released: (v) => ({
    title: "That time has gone",
    text: v.kind === "card" ? "A card wasn't saved in time, so the booking didn't go ahead. Nothing has been taken." : "The deposit wasn't paid in time, so the booking didn't go ahead and nothing has been taken. If you paid just as it ran out, you'll be refunded in full.",
  }),
  cancelled: () => ({ title: "This booking is cancelled", text: "There is nothing to do here." }),
  refunded: (v) => ({
    title: "Refunded",
    text: `Your ${formatMoneyShort(v.amountMinor)}${v.kind === "card" ? "" : " deposit"} is on its way back to you. It can take 5 to 10 days to show on your card.`,
  }),
  credit: (v) => ({
    title: "This visit didn't go ahead",
    text: `Your ${formatMoneyShort(v.amountMinor)} deposit is kept as credit towards your next visit.`,
  }),
  kept: (v) => ({ title: "This visit didn't go ahead", text: `${v.kind === "card" ? `Your card was charged ${formatMoneyShort(v.amountMinor)}` : `The ${formatMoneyShort(v.amountMinor)} deposit was kept`}, under the terms you booked on.` }),
};

function Shown({ token, view: v, state, checking, bookUrl }: { token: string; view: PayView; state: PayState; checking: boolean; bookUrl: string | null }) {
  if (checking) {
    return (
      <div className="flex flex-col gap-4" aria-live="polite">
        <LoaderCircle className="h-8 w-8 motion-safe:animate-spin" aria-hidden="true" />
        <Heading>{v.kind === "card" ? "Checking your card" : "Checking your payment"}</Heading>
        <p className="m-0 text-[17px] leading-relaxed">This takes a few seconds. You can leave this page: we&rsquo;ll text you once you&rsquo;re booked in.</p>
      </div>
    );
  }
  if (state === "awaiting") return <ToPay token={token} view={v} />;
  if (state === "paid" || state === "saved" || state === "booked") return <Booked view={v} state={state} />;
  const words = WORDS[state](v);
  return (
    <>
      <Heading>{words.title}</Heading>
      <p className="m-0 text-[17px] leading-relaxed">{words.text}</p>
      {state === "released" && bookUrl && (
        <a href={bookUrl} className={BUTTON} style={{ background: INK, color: CREAM }}>
          Choose another time
        </a>
      )}
      <CallSalon view={v} />
    </>
  );
}

function Visit({ view: v }: { view: PayView }) {
  const tz = v.salon.timeZone;
  return (
    <div className="space-y-1">
      <p className="m-0 text-[21px] font-bold tabular-nums">
        {longDay(zonedDateString(new Date(v.start), tz), tz, true)}
        <br />
        {timeText(v.start, tz)}
      </p>
      <p className="m-0">
        {v.service} with {v.stylist}
      </p>
      <p className="m-0 text-sm" style={{ color: MUTED }}>
        {v.salon.name}
        {v.salon.address ? `, ${v.salon.address}` : ""}
      </p>
    </div>
  );
}

function ToPay({ token, view: v }: { token: string; view: PayView }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/pay/${encodeURIComponent(token)}`, { method: "POST" });
      const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string; reload?: boolean };
      if (res.ok && body.url) {
        window.location.href = body.url;
        return;
      }
      if (body.reload) return window.location.reload();
      setError(body.error ?? "That didn't work. Try again.");
    } catch {
      setError("That didn't work. Check your connection and try again.");
    }
    setBusy(false);
  };
  return (
    <>
      <div className="flex flex-col gap-2">
        <Heading>{v.kind === "card" ? "Save a card to book" : `Pay ${formatMoneyShort(v.amountMinor)} to book`}</Heading>
        <p className="m-0 text-[17px] leading-relaxed">
          {v.expiresAt ? <>We&rsquo;re holding this time for you until <HeldUntil at={v.expiresAt} timeZone={v.salon.timeZone} />.</> : <>We&rsquo;re holding this time for you.</>}
        </p>
      </div>
      <div className="rounded-[22px] border-[1.5px] border-[#16121A] bg-white p-5">
        <Visit view={v} />
      </div>
      <PolicyList lines={v.policy} />
      <div className="flex flex-col gap-2">
        {error && (
          <p role="alert" className="m-0 rounded-xl border border-orange-300 bg-orange-50 p-3 text-sm">
            {error}
          </p>
        )}
        <button type="button" onClick={pay} disabled={busy} aria-busy={busy} className={BUTTON} style={{ background: INK, color: CREAM }}>
          {busy && <LoaderCircle className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" />}
          {v.kind === "card" ? "Save my card" : `Pay ${formatMoneyShort(v.amountMinor)} deposit`}
        </button>
        <p className="m-0 text-center text-xs" style={{ color: MUTED }}>
          {v.kind === "card" ? "Nothing is taken now. On Stripe\u2019s secure page." : "Card, Apple Pay or Google Pay, on Stripe\u2019s secure page."}
        </p>
      </div>
    </>
  );
}

/** "3:40pm", or with the day when it is not today. */
export function HeldUntil({ at, timeZone }: { at: string; timeZone: string }) {
  const day = zonedDateString(new Date(at), timeZone);
  const today = day === zonedDateString(new Date(), timeZone);
  return (
    <b className="tabular-nums">
      {timeText(at, timeZone)}
      {today ? "" : ` on ${longDay(day, timeZone, false)}`}
    </b>
  );
}

/** The terms, one line each. */
export function PolicyList({ lines }: { lines: string[] }) {
  return (
    <ul className="m-0 list-none space-y-2 rounded-2xl bg-[#F2E8DC] p-4 text-[15px]">
      {lines.map((l) => (
        <li key={l} className="flex gap-2">
          <Info className="mt-1 h-4 w-4 shrink-0 text-[#3D3447]" aria-hidden="true" />
          <span className="whitespace-pre-line">{l}</span>
        </li>
      ))}
    </ul>
  );
}

function Booked({ view: v, state }: { view: PayView; state: "paid" | "saved" | "booked" }) {
  const ics = icsFor({
    start: v.start,
    durationMinutes: v.durationMinutes,
    title: `${v.service} at ${v.salon.name}`,
    location: v.salon.address,
    description: v.bookingNumber ? `Booking ${v.bookingNumber}` : "",
  });
  return (
    <div className="flex flex-col gap-6" aria-live="polite">
      <span className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
        <Check className="h-7 w-7" strokeWidth={2.6} aria-hidden="true" />
      </span>
      <div className="flex flex-col gap-2">
        <Heading>You&rsquo;re booked</Heading>
        <p className="m-0 text-[17px] leading-relaxed">
          {state === "paid"
            ? `Your ${formatMoneyShort(v.amountMinor)} deposit is paid. It comes off your bill on the day.`
            : state === "saved"
              ? "Your card is saved and nothing has been taken."
              : "There is nothing to pay now."}
        </p>
      </div>
      <div className="flex flex-col gap-4 rounded-[22px] border-[1.5px] border-[#16121A] bg-white p-5">
        {v.bookingNumber !== null && (
          <div className="flex justify-between text-sm">
            <span style={{ color: MUTED }}>Booking number</span>
            <span className="font-bold tracking-wide">{v.bookingNumber}</span>
          </div>
        )}
        <Visit view={v} />
        <a
          href={`data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`}
          download="appointment.ics"
          className={`${styles.press} flex h-12 items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#16121A] text-[0.95rem] font-semibold`}
        >
          <Calendar className="h-4 w-4" aria-hidden="true" /> Add to calendar
        </a>
      </div>
      <CallSalon view={v} />
    </div>
  );
}

function CallSalon({ view: v }: { view: PayView }) {
  if (!v.salon.phone) return null;
  return (
    <p className="m-0 text-sm" style={{ color: MUTED }}>
      Any questions? Ring {v.salon.name} on{" "}
      <a className="font-semibold underline" href={`tel:${v.salon.phone}`}>
        {v.salon.phone}
      </a>
      .
    </p>
  );
}
