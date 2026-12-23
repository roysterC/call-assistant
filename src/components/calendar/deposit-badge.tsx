"use client";

/** A booking's deposit in a few words, on the diary's cards: still to be paid, or paid. */

import { useT } from "@/components/providers/language-provider";
import type { Translate } from "@/lib/i18n";
import { shownDeposit, type PaymentSummary } from "@/lib/deposits/summary";
import { formatMoneyShort } from "@/lib/money";
import { cn } from "@/lib/utils";

/** The badge's words, or null for a booking with nothing to say about a deposit. */
export function depositWords(payments: PaymentSummary[] | undefined, t: Translate): { text: string; tone: "due" | "paid" | "bad" } | null {
  const p = shownDeposit(payments);
  if (!p) return null;
  if (p.disputedAt) return { text: t("dep.badge.disputed"), tone: "bad" };
  if (p.status === "awaiting") return { text: t(p.kind === "card" ? "dep.badge.cardDue" : "dep.badge.due"), tone: "due" };
  if (p.status === "saved") return { text: t("dep.badge.card"), tone: "paid" };
  if (p.status === "paid") return { text: t("dep.badge.paid", { amount: formatMoneyShort(p.amountMinor) }), tone: "paid" };
  return null;
}

export function DepositBadge({ payments, className }: { payments: PaymentSummary[] | undefined; className?: string }) {
  const { t } = useT();
  const words = depositWords(payments, t);
  if (!words) return null;
  return (
    <span
      className={cn(
        "inline-block w-fit max-w-full shrink-0 truncate rounded-full px-1.5 py-px text-[10.5px] font-bold",
        words.tone === "due" && "bg-papaya-whip-600 text-light-bronze-200",
        words.tone === "paid" && "bg-tea-green-800 text-tea-green-100",
        words.tone === "bad" && "bg-red-50 text-red-800",
        className
      )}
    >
      {words.text}
    </span>
  );
}
