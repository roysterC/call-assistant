"use client";

/**
 * A booking's deposit on its card in the diary: where it stands, and what
 * the desk can do about it (src/lib/deposits/desk.ts). With none yet, a way
 * to ask for one, for a booking still to come at a salon that takes them.
 */

import { useEffect, useState } from "react";
import { Banknote } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { minutesOfDay } from "@/lib/calendar-layout";
import { canRefund, shownDeposit, type PaymentSummary } from "@/lib/deposits/summary";
import { minutesTime, type MessageKey } from "@/lib/i18n";
import { formatMoney, minorToInput, parseMoney } from "@/lib/money";
import { shownFailureReason, textFailureKey } from "@/lib/text-failure";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";

type Action = "ask" | "resend" | "paid_in_person" | "waive" | "refund" | "charge" | "remove_card";
/** Asked about first: money moving, or a claim on it let go. */
type Sure = "refund" | "waive" | "charge" | "remove_card";

const SURE: Record<Sure, Record<"ask" | "body" | "yes", MessageKey>> = {
  refund: { ask: "dep.desk.refundAsk", body: "dep.desk.refundBody", yes: "dep.desk.refund" },
  waive: { ask: "dep.desk.waiveAsk", body: "dep.desk.waiveBody", yes: "dep.desk.waive" },
  charge: { ask: "dep.desk.chargeAsk", body: "dep.desk.chargeBody", yes: "dep.desk.charge" },
  remove_card: { ask: "dep.desk.removeCardAsk", body: "dep.desk.removeCardBody", yes: "dep.desk.removeCard" },
};

const chip =
  "inline-flex min-h-9 items-center rounded-[10px] border border-tea-green-600 bg-card px-3 text-[13px] font-semibold hover:bg-tea-green-900 disabled:opacity-50 phone:min-h-11";

export function DepositPanel({
  appointmentId,
  payments,
  firstName,
  timeZone,
  mayAsk,
  open,
  missed,
  onPayments,
}: {
  appointmentId: string;
  payments: PaymentSummary[];
  firstName: string;
  timeZone: string;
  /** The salon takes deposits, and this booking is still to come. */
  mayAsk: boolean;
  /** The booking is in the diary: what is asked for or paid can still change. */
  open: boolean;
  /** They didn't come, or it was cancelled: a card they saved can be charged. */
  missed: boolean;
  onPayments: (payments: PaymentSummary[]) => void;
}) {
  const { t, locale, clock } = useT();
  const p = shownDeposit(payments);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; url?: string } | null>(null);
  const [sure, setSure] = useState<Sure | null>(null);
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [canAsk, setCanAsk] = useState(false);
  // What the salon asks for: money, or a card saved.
  const [card, setCard] = useState(false);
  const [payBy, setPayBy] = useState<Date | null>(null);

  // Whether one can be asked for, and what the settings would make it.
  const none = !p && mayAsk;
  useEffect(() => {
    if (!none) return;
    let on = true;
    void (async () => {
      try {
        const res = await apiFetch(`/api/appointments/${appointmentId}/deposit`);
        const data = await res.json();
        if (!on || !res.ok) return;
        setCanAsk(Boolean(data.canAsk));
        setCard(data.kind === "card");
        setPayBy(data.payBy ? new Date(data.payBy) : null);
        setAmount(minorToInput(data.suggestedMinor ?? null));
      } catch {
        // Not offered: the rest of the card is unaffected.
      }
    })();
    return () => {
      on = false;
    };
  }, [none, appointmentId]);

  const reasonText = (reason: string | null) => {
    if (!reason) return "";
    const key = textFailureKey(reason);
    return key ? t(key) : (shownFailureReason(reason) ?? "");
  };

  const act = async (action: Action) => {
    const amountMinor = action === "ask" || (action === "paid_in_person" && !p) ? parseMoney(amount) : undefined;
    if (amountMinor === null) return setError(t("dep.desk.badAmount"));
    setBusy(action);
    setError(null);
    setNote(null);
    try {
      const res = await apiFetch(`/api/appointments/${appointmentId}/deposit`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, amountMinor }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setError(data.error || t("dep.desk.failed"));
      setSure(null);
      setAsking(false);
      onPayments(data.payments ?? []);
      if (action === "ask" || action === "resend") {
        setNote(
          data.textSent
            ? { text: t("dep.desk.sent") }
            : { text: t("dep.desk.notSent", { reason: reasonText(data.textError) }), url: data.url }
        );
      } else if (action === "refund" && p?.method === "stripe") setNote({ text: t("dep.desk.refunded") });
      else if (action === "charge") setNote({ text: t(data.textSent ? "dep.desk.chargedTexted" : "dep.desk.charged") });
    } catch {
      setError(t("common.noServer"));
    } finally {
      setBusy(null);
    }
  };

  if (!p && !(none && canAsk) && !note && !error) return null;

  const button = (action: Action, words: string, onClick: () => void = () => void act(action)) => (
    <button key={action} type="button" onClick={onClick} disabled={busy !== null} className={chip}>
      {busy === action ? "…" : words}
    </button>
  );

  const when = (at: Date) => ({
    time: minutesTime(minutesOfDay(at, timeZone), clock),
    date: at.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", timeZone }),
  });
  const amountText = p ? formatMoney(p.amountMinor) : "";
  const until = p?.expiresAt ? new Date(p.expiresAt) : null;
  const isCard = p?.kind === "card";
  const words = !p
    ? null
    : p.status === "awaiting"
      ? until
        ? t(isCard ? "dep.sheet.cardDueUntil" : "dep.sheet.dueUntil", { amount: amountText, ...when(until) })
        : t(isCard ? "dep.sheet.cardDue" : "dep.sheet.due", { amount: amountText })
      : p.status === "saved"
        ? t(missed ? "dep.sheet.cardOwed" : "dep.sheet.cardSaved", { amount: amountText })
      : isCard && (p.status === "kept" || p.status === "refunded")
        ? t(p.status === "kept" ? "dep.sheet.cardCharged" : "dep.sheet.cardRefunded", { amount: amountText })
      : p.status === "refunded" || p.status === "kept" || p.status === "credit"
        ? t(`dep.sheet.${p.status}`, { amount: amountText })
        : t(p.method === "in_person" ? "dep.sheet.paidInPerson" : "dep.sheet.paid", { amount: amountText });
  const waiting = !p || p.status === "awaiting" || (p.status === "saved" && missed) || p.disputedAt || p.error;

  return (
    <div
      className={cn(
        "flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-[13px] leading-normal",
        !p ? "border-tea-green-700 bg-card" : waiting ? "border-papaya-whip-400 bg-papaya-whip-900" : "border-tea-green-700 bg-tea-green-900"
      )}
    >
      <Banknote className={cn("mt-0.5 h-4 w-4 shrink-0", p && waiting ? "text-light-bronze-300" : "text-tea-green-200")} aria-hidden="true" />
      <div className="grid min-w-0 flex-1 gap-2">
        {p && (
          <p role="status">
            <span className="font-semibold">{words}</span>
            {p.disputedAt && <span className="block">{t("dep.sheet.disputed")}</span>}
            {p.status === "awaiting" && p.linkError && !note && (
              <span className="block">{t("dep.desk.linkUnsent", { reason: reasonText(p.linkError) })}</span>
            )}
            {p.error && <span className="block">{t("dep.sheet.error", { reason: p.error })}</span>}
          </p>
        )}

        {sure && p ? (
          <div className="grid gap-2">
            <p>
              <span className="font-semibold">{t(SURE[sure].ask, { amount: amountText })}</span>{" "}
              {t(sure === "refund" && p.method === "in_person" ? "dep.desk.refundBodyInPerson" : SURE[sure].body, { amount: amountText })}
            </p>
            <div className="flex flex-wrap gap-2">
              {button(sure, t(SURE[sure].yes, { amount: amountText }))}
              <button type="button" onClick={() => setSure(null)} disabled={busy !== null} className={cn(chip, "border-transparent bg-transparent")}>
                {t("common.cancel")}
              </button>
            </div>
          </div>
        ) : p ? (
          <div className="flex flex-wrap gap-2 empty:hidden">
            {open && p.status === "awaiting" && [
              button("resend", t("dep.desk.again")),
              ...(isCard ? [] : [button("paid_in_person", t("dep.desk.inPerson"))]),
              button("waive", t("dep.desk.waive"), () => setSure("waive")),
            ]}
            {p.status === "saved" && missed && button("charge", t("dep.desk.charge", { amount: amountText }), () => setSure("charge"))}
            {p.status === "saved" && button("remove_card", t(missed ? "dep.desk.letOff" : "dep.desk.removeCard"), () => setSure("remove_card"))}
            {canRefund(p) && button("refund", t("dep.desk.refund"), () => setSure("refund"))}
          </div>
        ) : none && canAsk ? (
          asking ? (
            <div className="grid gap-2">
              <label className="flex items-center gap-2 font-semibold">
                {t(card ? "dep.desk.cardAmount" : "dep.desk.amount")}
                <span className="flex h-10 items-center gap-1 rounded-[10px] border-[1.5px] border-tea-green-500 bg-card px-2.5 focus-within:border-tea-green-300 focus-within:ring-3 focus-within:ring-tea-green-800 phone:h-11">
                  <span className="font-normal text-muted-foreground">£</span>
                  <input
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder="0.00"
                    className="w-16 bg-transparent text-sm font-bold tabular-nums focus:outline-none phone:text-base"
                  />
                </span>
              </label>
              <p className="text-muted-foreground">{t(card ? "dep.desk.askHintCard" : "dep.desk.askHint", { name: firstName, ...(payBy ? when(payBy) : { time: "", date: "" }) })}</p>
              <div className="flex flex-wrap gap-2">
                {button("ask", t("dep.desk.sendLink"))}
                {!card && button("paid_in_person", t("dep.desk.alreadyPaid"))}
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setAsking(true)} className="justify-self-start font-semibold underline-offset-4 hover:underline phone:min-h-11">
              {t(card ? "dep.desk.askCard" : "dep.desk.ask")}
            </button>
          )
        ) : null}

        {(error || note) && (
          <p role="status" className={error ? "text-red-600" : "text-muted-foreground"}>
            {error ?? note?.text}
            {!error && note?.url && <span className="mt-1 block select-all break-all font-medium text-foreground">{note.url}</span>}
          </p>
        )}
      </div>
    </div>
  );
}
