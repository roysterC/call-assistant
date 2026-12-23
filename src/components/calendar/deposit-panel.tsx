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
import { minutesTime } from "@/lib/i18n";
import { formatMoney, minorToInput, parseMoney } from "@/lib/money";
import { shownFailureReason, textFailureKey } from "@/lib/text-failure";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";

type Action = "ask" | "resend" | "paid_in_person" | "waive" | "refund";

const chip =
  "inline-flex min-h-9 items-center rounded-[10px] border border-tea-green-600 bg-card px-3 text-[13px] font-semibold hover:bg-tea-green-900 disabled:opacity-50 phone:min-h-11";

export function DepositPanel({
  appointmentId,
  payments,
  firstName,
  timeZone,
  mayAsk,
  open,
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
  onPayments: (payments: PaymentSummary[]) => void;
}) {
  const { t, locale, clock } = useT();
  const p = shownDeposit(payments);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; url?: string } | null>(null);
  // Giving money back, or letting it go, is asked about first.
  const [sure, setSure] = useState<"refund" | "waive" | null>(null);
  const [asking, setAsking] = useState(false);
  const [amount, setAmount] = useState("");
  const [canAsk, setCanAsk] = useState(false);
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
  const words = !p
    ? null
    : p.status === "awaiting"
      ? until
        ? t("dep.sheet.dueUntil", { amount: amountText, ...when(until) })
        : t("dep.sheet.due", { amount: amountText })
      : p.status === "refunded" || p.status === "kept" || p.status === "credit"
        ? t(`dep.sheet.${p.status}`, { amount: amountText })
        : t(p.method === "in_person" ? "dep.sheet.paidInPerson" : "dep.sheet.paid", { amount: amountText });
  const waiting = !p || p.status === "awaiting" || p.disputedAt || p.error;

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
              <span className="font-semibold">{t(sure === "refund" ? "dep.desk.refundAsk" : "dep.desk.waiveAsk", { amount: amountText })}</span>{" "}
              {t(sure === "waive" ? "dep.desk.waiveBody" : p.method === "in_person" ? "dep.desk.refundBodyInPerson" : "dep.desk.refundBody")}
            </p>
            <div className="flex flex-wrap gap-2">
              {button(sure, t(sure === "refund" ? "dep.desk.refund" : "dep.desk.waive"))}
              <button type="button" onClick={() => setSure(null)} disabled={busy !== null} className={cn(chip, "border-transparent bg-transparent")}>
                {t("sheet.keepIt")}
              </button>
            </div>
          </div>
        ) : p ? (
          <div className="flex flex-wrap gap-2 empty:hidden">
            {open && p.status === "awaiting" && [
              button("resend", t("dep.desk.again")),
              button("paid_in_person", t("dep.desk.inPerson")),
              button("waive", t("dep.desk.waive"), () => setSure("waive")),
            ]}
            {canRefund(p) && button("refund", t("dep.desk.refund"), () => setSure("refund"))}
          </div>
        ) : none && canAsk ? (
          asking ? (
            <div className="grid gap-2">
              <label className="flex items-center gap-2 font-semibold">
                {t("dep.desk.amount")}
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
              <p className="text-muted-foreground">{t("dep.desk.askHint", { name: firstName, ...(payBy ? when(payBy) : { time: "", date: "" }) })}</p>
              <div className="flex flex-wrap gap-2">
                {button("ask", t("dep.desk.sendLink"))}
                {button("paid_in_person", t("dep.desk.alreadyPaid"))}
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setAsking(true)} className="justify-self-start font-semibold underline-offset-4 hover:underline phone:min-h-11">
              {t("dep.desk.ask")}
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
