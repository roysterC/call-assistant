"use client";

/** One service as a card to tick: name, length and price. Shared by every booking step that picks services. */

import { useT } from "@/components/providers/language-provider";
import { formatMoney } from "@/lib/money";
import type { SalonService } from "@/lib/salon-config";
import { cn } from "@/lib/utils";

export function ServiceCard({ service, on, onToggle }: { service: SalonService; on: boolean; onToggle: () => void }) {
  const { t } = useT();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className={cn(
        "flex min-h-[60px] items-center gap-2.5 rounded-[14px] border-[1.5px] px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        on ? "border-primary bg-tea-green-900" : "border-tea-green-700 bg-card hover:border-tea-green-500"
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border-[1.5px]",
          on ? "border-primary bg-primary text-primary-foreground" : "border-tea-green-500 bg-card text-transparent"
        )}
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="m5 12 5 5L20 7" />
        </svg>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{service.name}</span>
        <span className="block text-[12.5px] text-muted-foreground">{t("form.minShort", { n: service.durationMinutes })}</span>
      </span>
      <span className="shrink-0 text-sm font-bold tabular-nums">
        {service.priceMinor === null ? <span className="font-normal text-muted-foreground">{t("form.noPrice")}</span> : formatMoney(service.priceMinor)}
      </span>
    </button>
  );
}
