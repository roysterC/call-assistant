"use client";

/**
 * "Start from a list": the kind of salon, then a tick by each service it
 * does, with a typical length filled in and the price left to set. What is
 * ticked joins the price list (src/lib/starter-services.ts).
 */

import { useState } from "react";
import { ArrowLeft, Check } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { useLanguage, useT } from "@/components/providers/language-provider";
import { lengthText } from "@/components/onboarding/quick-services";
import { STARTER_KINDS, STARTER_KIND_NAMES, STARTER_SERVICES, type StarterKind } from "@/lib/starter-services";
import { cn } from "@/lib/utils";

export function StarterPicker({
  open,
  onOpenChange,
  have,
  onAdd,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Names already on the price list (lower case): shown ticked, not added twice. */
  have: Set<string>;
  onAdd: (kind: StarterKind, picked: number[]) => void;
}) {
  const { t } = useT();
  const { lang } = useLanguage();
  const [kind, setKind] = useState<StarterKind | null>(null);
  const [picked, setPicked] = useState<number[]>([]);

  const close = (o: boolean) => {
    onOpenChange(o);
    if (!o) {
      setKind(null);
      setPicked([]);
    }
  };
  const list = kind ? STARTER_SERVICES[kind] : [];
  // Already on the list, in either language (added in English, looked at in Vietnamese).
  const isHad = (i: number) => Object.values(list[i].name).some((n) => have.has(n.toLowerCase()));
  const fresh = picked.filter((i) => !isHad(i));

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className={cn("gap-4 sm:max-w-[30rem]", PHONE_SHEET)}>
        {!kind ? (
          <>
            <DialogTitle className="font-heading text-xl font-semibold">{t("onbs.kindTitle")}</DialogTitle>
            <p className="-mt-2 text-sm text-muted-foreground">{t("onbs.kindHint")}</p>
            <div className="grid grid-cols-2 gap-2">
              {STARTER_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  data-testid={`starter-kind-${k}`}
                  onClick={() => {
                    setKind(k);
                    // On to the list: its first tick box, not the sheet itself.
                    setTimeout(() => document.querySelector<HTMLElement>("[data-testid=starter-item]")?.focus(), 60);
                  }}
                  className="flex h-14 items-center justify-center rounded-xl border-[1.5px] border-input bg-card px-3 text-base font-semibold hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {STARTER_KIND_NAMES[k][lang]}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setKind(null);
                  setPicked([]);
                }}
                aria-label={t("common.back")}
                className="-ml-2 flex h-11 w-11 items-center justify-center rounded-xl hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <ArrowLeft className="h-5 w-5" aria-hidden />
              </button>
              <DialogTitle className="font-heading text-xl font-semibold">{STARTER_KIND_NAMES[kind][lang]}</DialogTitle>
            </div>
            <p className="-mt-2 text-sm text-muted-foreground">{t("onbs.tickHint")}</p>
            <ul className="divide-y divide-border rounded-xl border bg-card">
              {list.map((s, i) => {
                const already = isHad(i);
                const on = already || picked.includes(i);
                return (
                  <li key={i}>
                    <button
                      type="button"
                      role="checkbox"
                      data-testid="starter-item"
                      aria-checked={on}
                      aria-disabled={already || undefined}
                      onClick={() => !already && setPicked((p) => (p.includes(i) ? p.filter((x) => x !== i) : [...p, i]))}
                      className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2 text-left focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] border-[1.5px]",
                          on ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card",
                          already && "opacity-60"
                        )}
                      >
                        {on && <Check className="h-4 w-4" strokeWidth={3} />}
                      </span>
                      <span className="min-w-0 flex-1 text-[15px] font-medium">{s.name[lang]}</span>
                      <span className="shrink-0 text-[13px] text-muted-foreground tabular-nums">
                        {already ? t("onbs.added") : lengthText(s.minutes, t)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            {/* Always in sight under a long list, so a tick is never left without its button. */}
            <div className="sticky -bottom-5 -mx-5 -mb-5 bg-popover px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-2 phone:-bottom-[max(1rem,env(safe-area-inset-bottom))] phone:-mb-[max(1rem,env(safe-area-inset-bottom))]">
            <button
              type="button"
              data-testid="starter-add"
              disabled={fresh.length === 0}
              onClick={() => {
                onAdd(kind, fresh);
                close(false);
              }}
              className="h-12 w-full rounded-[14px] bg-primary text-base font-semibold text-primary-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              {fresh.length === 0 ? t("onbs.tickFirst") : fresh.length === 1 ? t("onbs.add1") : t("onbs.addN", { n: fresh.length })}
            </button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
