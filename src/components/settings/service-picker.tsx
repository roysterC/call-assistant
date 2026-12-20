"use client";

/**
 * Which services one team member does, in a popup over their edit window:
 * the edit window shows only a line ("All services", "6 of 11 services")
 * and opens this.
 *
 * All services (they do every service, a service added later included) or
 * only some: the ones ticked, by id, so renaming a service keeps it theirs.
 * The list is grouped as on the Services tab, each group with a tick of its
 * own and a count, and a search box for a long price list. None ticked means
 * nothing can be booked with them, and it says so. Nothing changes until Done.
 */

import { useMemo, useState } from "react";
import { Check, Minus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import type { SalonService } from "@/lib/salon-config";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";

export interface ServiceChoice {
  doesAllServices: boolean;
  /** The services they do, by id, when not all of them. */
  serviceIds: string[];
}

type Listed = SalonService & { id: string };

/** A tick box drawn as the app's own: ticked, part-ticked (a group), or not. */
function Tick({ state }: { state: "on" | "some" | "off" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-5 shrink-0 items-center justify-center rounded-md",
        state === "off" ? "border-[1.5px] border-tea-green-500 bg-card" : "bg-primary text-primary-foreground"
      )}
    >
      {state === "on" && <Check className="size-3.5" strokeWidth={3.2} />}
      {state === "some" && <Minus className="size-3.5" strokeWidth={3.2} />}
    </span>
  );
}

export function ServicePicker({
  open,
  onOpenChange,
  name,
  services,
  value,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Their first name, for the title. */
  name: string;
  /** The price list, each with its id. */
  services: SalonService[];
  value: ServiceChoice;
  onChange: (next: ServiceChoice) => void;
}) {
  const { t } = useT();
  const [draft, setDraft] = useState<ServiceChoice>({ doesAllServices: true, serviceIds: [] });
  const [query, setQuery] = useState("");
  const [seeded, setSeeded] = useState(false);

  const listed = useMemo(() => services.filter((s): s is Listed => Boolean(s.id)), [services]);
  // A ticked service no longer on the list (removed) is dropped on Done.
  const known = useMemo(() => new Set(listed.map((s) => s.id)), [listed]);

  if (open && !seeded) {
    setSeeded(true);
    setDraft({ doesAllServices: value.doesAllServices, serviceIds: value.serviceIds.filter((id) => known.has(id)) });
    setQuery("");
  }
  if (!open && seeded) setSeeded(false);

  const q = query.trim().toLowerCase();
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
  const shown = groups
    .map((g) => ({ ...g, items: q ? g.items.filter((s) => s.name.toLowerCase().includes(q)) : g.items }))
    .filter((g) => g.items.length > 0);

  const ticked = (id: string) => draft.serviceIds.includes(id);
  function toggle(ids: string[], on: boolean) {
    setDraft((d) => ({
      ...d,
      serviceIds: on ? [...new Set([...d.serviceIds, ...ids])] : d.serviceIds.filter((x) => !ids.includes(x)),
    }));
  }

  function done() {
    // In the list's own order, so the summary and the stored value are stable.
    onChange({
      doesAllServices: draft.doesAllServices,
      serviceIds: draft.doesAllServices ? [] : listed.map((s) => s.id).filter(ticked),
    });
    onOpenChange(false);
  }

  const n = draft.serviceIds.filter((id) => known.has(id)).length;

  return (
    // Over a team member's edit window: a click on the dimmed page does
    // nothing, so their Done can't be reached past this (losing the ticks).
    <Dialog open={open} onOpenChange={onOpenChange} disablePointerDismissal>
      <DialogContent dimNested className={cn("gap-0 p-0 sm:max-w-[34rem]", PHONE_SHEET, "phone:flex phone:flex-col phone:overflow-hidden")}>
        <DialogHeader className="px-5 pt-5 pr-14 md:px-6">
          <DialogTitle className="font-heading text-lg font-semibold">{t("pick.title", { name })}</DialogTitle>
          <p className="text-[13px] text-muted-foreground">{t("pick.sub", { name })}</p>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col gap-3.5 px-5 pt-4 pb-5 md:px-6">
          <Segmented
            label={t("sty.services")}
            value={draft.doesAllServices ? "all" : "some"}
            onChange={(v) => setDraft((d) => ({ ...d, doesAllServices: v === "all" }))}
            options={[
              { value: "all", label: t("pick.all") },
              { value: "some", label: t("pick.onlySome") },
            ]}
          />

          {draft.doesAllServices ? (
            <p className="text-xs text-muted-foreground">{t("pick.allHint")}</p>
          ) : (
            <>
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

              {/* A phone: the list takes what the sheet has left, so Done stays in sight. */}
              <div className="min-h-0 flex-1 overflow-y-auto rounded-[14px] border border-border bg-card md:max-h-[50vh] md:flex-none">
                {shown.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("pick.noMatch")}</p>
                ) : (
                  shown.map((g) => {
                    const ids = g.items.map((s) => s.id);
                    const on = ids.filter(ticked).length;
                    const all = groups.find((x) => x.name === g.name)!.items;
                    const onAll = all.filter((s) => ticked(s.id)).length;
                    return (
                      <section key={g.name || "-"} className="border-b border-border last:border-b-0">
                        {g.name && (
                          <button
                            type="button"
                            onClick={() => toggle(ids, on < ids.length)}
                            aria-pressed={on === ids.length}
                            className="flex min-h-11 w-full items-center gap-2.5 bg-tea-green-900 px-3.5 py-2 text-left text-sm font-semibold hover:bg-tea-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                          >
                            <Tick state={on === 0 ? "off" : on === ids.length ? "on" : "some"} />
                            <span className="flex-1">{g.name}</span>
                            <span className="text-xs font-normal tabular-nums text-muted-foreground">{t("pick.groupN", { n: onAll, total: all.length })}</span>
                          </button>
                        )}
                        <ul className="grid px-3.5 py-1 md:grid-cols-2 md:gap-x-4">
                          {g.items.map((s) => (
                            <li key={s.id}>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={ticked(s.id)}
                                onClick={() => toggle([s.id], !ticked(s.id))}
                                className="flex min-h-11 w-full items-center gap-2.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9"
                              >
                                <Tick state={ticked(s.id) ? "on" : "off"} />
                                <span className={cn("min-w-0 flex-1", !ticked(s.id) && "text-muted-foreground")}>{s.name}</span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </section>
                    );
                  })
                )}
              </div>
              <p className={cn("text-xs", n === 0 ? "font-semibold text-destructive" : "text-muted-foreground")}>
                {n === 0 ? t("pick.nothing") : t("pick.newOff", { name })}
              </p>
            </>
          )}
        </div>

        <DialogFooter className="m-0 flex-row items-center gap-2 rounded-none border-t bg-popover px-5 py-3.5 md:px-6">
          <span className="mr-auto text-[13px] tabular-nums text-muted-foreground">
            {!draft.doesAllServices && t("pick.some", { n, total: listed.length })}
          </span>
          <Button type="button" variant="outline" className="h-11 md:h-10" onClick={() => onOpenChange(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" className="h-11 px-6 md:h-10" onClick={done}>
            {t("pick.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
