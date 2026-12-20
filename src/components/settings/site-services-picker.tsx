"use client";

/**
 * How each service shows on the salon's website, in a popup over Settings ›
 * Website & booking: the tab shows only the counts ("9 bookable · 1 enquire")
 * and opens this.
 *
 * Three choices a service: Bookable (a Book button), Enquire (an Enquire
 * button: an enquiry the salon rings back, in Callbacks) or Not bookable (on
 * the price list, no button). Grouped as on the Services tab, each group with
 * a choice that sets all of it, and a search box for a long price list.
 * Nothing changes until Done; Save then saves it with the rest.
 */

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { radioKeys } from "@/components/ui/filter-chip";
import { siteModeOf, type SiteMode } from "@/lib/catalogue";
import { formatMoneyShort } from "@/lib/money";
import type { SalonService } from "@/lib/salon-config";
import { useT } from "@/components/providers/language-provider";
import type { Translate } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const MODES: readonly SiteMode[] = ["book", "enquire", "none"];

type Listed = SalonService & { id: string };

/** "9 bookable · 1 enquire · 1 not bookable", leaving out the ones at none. */
export function siteModesSummary(services: SalonService[], t: Translate): string {
  const n = { book: 0, enquire: 0, none: 0 };
  for (const s of services) n[siteModeOf(s)]++;
  const parts = MODES.filter((m) => n[m] > 0).map((m) => t(`siteSvc.count.${m}`, { n: n[m] }));
  return parts.length ? parts.join(" · ") : t("siteSvc.empty");
}

/** One service's choice, or a group's (null while its services differ). */
function ModeChoice({
  value,
  onChange,
  label,
}: {
  value: SiteMode | null;
  onChange: (m: SiteMode) => void;
  label: string;
}) {
  const { t } = useT();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={radioKeys(MODES, (value ?? MODES[0]) as SiteMode, onChange)}
      // On a phone, across the row's width under the name; beside it on a wider screen.
      className="flex shrink-0 gap-0.5 rounded-[11px] bg-tea-green-900 p-[3px] max-sm:w-full sm:inline-flex"
    >
      {MODES.map((m, i) => {
        const on = m === value;
        return (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={on}
            data-value={m}
            tabIndex={on || (value === null && i === 0) ? 0 : -1}
            onClick={() => onChange(m)}
            className={cn(
              "h-10 flex-1 whitespace-nowrap rounded-[9px] px-1.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 sm:h-8 sm:flex-none sm:px-2.5",
              on ? "bg-card font-semibold text-foreground shadow-surface" : "font-medium text-muted-foreground hover:text-foreground"
            )}
          >
            {t(`siteSvc.${m}`)}
          </button>
        );
      })}
    </div>
  );
}

export function SiteServicesPicker({
  open,
  onOpenChange,
  services,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The price list, each with its id. */
  services: SalonService[];
  /** Each service's choice, by id, on Done. */
  onDone: (modes: Record<string, SiteMode>) => void;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState<Record<string, SiteMode>>({});
  const [query, setQuery] = useState("");
  const [seeded, setSeeded] = useState(false);

  const listed = useMemo(() => services.filter((s): s is Listed => Boolean(s.id)), [services]);

  if (open && !seeded) {
    setSeeded(true);
    setDraft(Object.fromEntries(listed.map((s) => [s.id, siteModeOf(s)])));
    setQuery("");
  }
  if (!open && seeded) setSeeded(false);

  const groups = useMemo(() => {
    const out: Array<{ name: string; items: Listed[] }> = [];
    for (const s of listed) {
      const g = s.category?.trim() || "";
      let group = out.find((x) => x.name === g);
      if (!group) out.push((group = { name: g, items: [] }));
      group.items.push(s);
    }
    return out;
  }, [listed]);
  const q = query.trim().toLowerCase();
  const shown = groups
    .map((g) => ({ ...g, items: q ? g.items.filter((s) => s.name.toLowerCase().includes(q)) : g.items }))
    .filter((g) => g.items.length > 0);

  const modeOf = (id: string): SiteMode => draft[id] ?? "book";
  const set = (ids: string[], m: SiteMode) => setDraft((d) => ({ ...d, ...Object.fromEntries(ids.map((id) => [id, m])) }));

  const counts = { book: 0, enquire: 0, none: 0 };
  for (const s of listed) counts[modeOf(s.id)]++;
  const summary = MODES.filter((m) => counts[m] > 0)
    .map((m) => t(`siteSvc.count.${m}`, { n: counts[m] }))
    .join(" · ");

  return (
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent className={cn("gap-0 p-0 sm:max-w-[40rem]", PHONE_SHEET, "phone:flex phone:flex-col phone:overflow-hidden")}>
        <DialogHeader className="px-5 pt-5 pr-14 md:px-6">
          <DialogTitle className="font-heading text-lg font-semibold">{t("siteSvc.title")}</DialogTitle>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3.5 px-5 pt-3 pb-5 md:px-6">
          {/* What each choice puts on the page. */}
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground">
            {MODES.map((m) => (
              <div key={m} className="contents">
                <dt className="font-semibold text-foreground">{t(`siteSvc.${m}`)}</dt>
                <dd>{t(`siteSvc.key.${m}`)}</dd>
              </div>
            ))}
          </dl>

          {listed.length > 8 && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                type="search"
                aria-label={t("pick.search")}
                placeholder={t("pick.search")}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-11 pl-9 md:h-10"
              />
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-border bg-card md:max-h-[52vh] md:flex-none">
            {shown.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("pick.noMatch")}</p>
            ) : (
              shown.map((g) => {
                const ids = g.items.map((s) => s.id);
                const first = modeOf(ids[0]);
                const same = ids.every((id) => modeOf(id) === first);
                return (
                  <section key={g.name || "-"} aria-label={g.name || undefined} className="border-b border-border last:border-b-0">
                    {g.name && (
                      <div className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 bg-tea-green-900 px-3.5 py-2">
                        <h3 className="min-w-0 flex-1 text-sm font-semibold">{g.name}</h3>
                        <ModeChoice value={same ? first : null} onChange={(m) => set(ids, m)} label={t("siteSvc.groupLabel", { group: g.name })} />
                      </div>
                    )}
                    <ul>
                      {g.items.map((s) => (
                        <li key={s.id} className="flex flex-col gap-2 border-t border-border/60 px-3.5 py-2.5 first:border-t-0 sm:flex-row sm:items-center sm:gap-3 sm:py-2">
                          <span className="flex min-w-0 flex-1 items-baseline gap-3">
                            <span className={cn("min-w-0 flex-1 text-sm", modeOf(s.id) === "none" && "text-muted-foreground")}>{s.name}</span>
                            {s.priceMinor !== null && (
                              <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{formatMoneyShort(s.priceMinor)}</span>
                            )}
                          </span>
                          <ModeChoice value={modeOf(s.id)} onChange={(m) => set([s.id], m)} label={s.name} />
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })
            )}
          </div>
        </div>

        <DialogFooter className="m-0 flex-row items-center gap-2 rounded-none border-t bg-popover px-5 py-3.5 md:px-6">
          <span className="mr-auto min-w-0 text-[13px] tabular-nums text-muted-foreground">{summary}</span>
          <Button type="button" variant="outline" className="h-11 md:h-10" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            className="h-11 px-6 md:h-10"
            onClick={() => {
              onDone(draft);
              onOpenChange(false);
            }}
          >
            {t("pick.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
