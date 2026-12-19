"use client";

/**
 * Which services one team member does, chosen in a pop-up.
 *
 * "All services" is a switch of its own: on, they do every service on the
 * price list, a service added later included. Off, they do the services
 * ticked, by id, so renaming a service keeps it theirs; none ticked means
 * nothing can be booked with them, and the pop-up says so.
 *
 * The services list can run to dozens, so the editor shows a one-line
 * summary and the pop-up has a search box and the full list. Nothing changes
 * until Done, so Cancel leaves them as they were.
 */

import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { SalonService } from "@/lib/salon-config";
import { useT } from "@/components/providers/language-provider";

export interface ServiceChoice {
  doesAllServices: boolean;
  /** The services they do, by id, when not all of them. */
  serviceIds: string[];
}

export function ServicePicker({
  stylistName,
  services,
  value,
  onChange,
}: {
  stylistName: string;
  /** The price list, each with its id. */
  services: SalonService[];
  value: ServiceChoice;
  onChange: (next: ServiceChoice) => void;
}) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<ServiceChoice>({ doesAllServices: true, serviceIds: [] });
  const [query, setQuery] = useState("");

  const listed = useMemo(() => services.filter((s): s is SalonService & { id: string } => Boolean(s.id)), [services]);
  // A ticked service no longer on the list (removed) is not shown, and is
  // dropped on Done rather than kept invisibly.
  const known = useMemo(() => new Set(listed.map((s) => s.id)), [listed]);
  const current = value.serviceIds.filter((id) => known.has(id));
  const nameOf = (id: string) => listed.find((s) => s.id === id)?.name ?? "";

  const q = query.trim().toLowerCase();
  const shown = q ? listed.filter((s) => s.name.toLowerCase().includes(q)) : listed;

  function start() {
    setDraft({ doesAllServices: value.doesAllServices, serviceIds: current });
    setQuery("");
    setOpen(true);
  }

  function toggle(id: string) {
    setDraft((d) => ({ ...d, serviceIds: d.serviceIds.includes(id) ? d.serviceIds.filter((n) => n !== id) : [...d.serviceIds, id] }));
  }

  function done() {
    // In the list's own order, so the summary and the stored value are stable.
    onChange({
      doesAllServices: draft.doesAllServices,
      serviceIds: draft.doesAllServices ? [] : listed.map((s) => s.id).filter((id) => draft.serviceIds.includes(id)),
    });
    setOpen(false);
  }

  const who = stylistName.trim() || t("pick.thisStylist");
  const summary = (selected: string[]) => {
    const names = selected.map(nameOf);
    return names.length === 1
      ? names[0]
      : names.length === 2
        ? t("pick.two", { a: names[0], b: names[1] })
        : t("pick.more", { a: names[0], n: names.length - 1 });
  };

  return (
    <>
      <div className="mt-1 flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" size="sm" onClick={start} aria-label={t("pick.choose", { name: who })}>
          {value.doesAllServices ? t("pick.all") : t("pick.some", { n: current.length, total: listed.length })}
          <span className="ml-1 text-muted-foreground">· {t("pick.edit")}</span>
        </Button>
        <span className={`min-w-0 truncate text-xs ${!value.doesAllServices && current.length === 0 ? "text-destructive" : "text-muted-foreground"}`}>
          {value.doesAllServices ? t("pick.everything") : current.length === 0 ? t("pick.nothing") : summary(current)}
        </span>
      </div>

      {/* Opened over a team member's drawer: the page behind is dimmed and a
          click on it does nothing, so the drawer's own Done can't be reached
          (closing this and losing the ticks). Done, Cancel, ✕ or Esc close it. */}
      <Dialog open={open} onOpenChange={setOpen} disablePointerDismissal>
        <DialogContent dimNested className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t("pick.title", { name: who })}</DialogTitle>
          </DialogHeader>

          <label className="flex cursor-pointer items-start gap-3 rounded-md border px-3 py-2.5 text-sm">
            <input
              type="checkbox"
              role="switch"
              aria-checked={draft.doesAllServices}
              checked={draft.doesAllServices}
              onChange={(e) => setDraft((d) => ({ ...d, doesAllServices: e.target.checked }))}
              className="mt-0.5 h-4 w-4 accent-primary"
            />
            <span>
              <span className="block font-medium">{t("pick.all")}</span>
              <span className="block text-xs text-muted-foreground">{t("pick.allHint")}</span>
            </span>
          </label>

          {!draft.doesAllServices && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label={t("pick.search")}
                  placeholder={t("pick.search")}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-9"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className={draft.serviceIds.length === 0 ? "text-destructive" : undefined}>
                  {draft.serviceIds.length === 0 ? t("pick.nothing") : t("pick.ticked", { n: draft.serviceIds.length })}
                </span>
                <span className="flex gap-3">
                  <button type="button" className="hover:text-foreground hover:underline" onClick={() => setDraft((d) => ({ ...d, serviceIds: listed.map((s) => s.id) }))}>
                    {t("pick.tickAll")}
                  </button>
                  <button type="button" className="hover:text-foreground hover:underline" onClick={() => setDraft((d) => ({ ...d, serviceIds: [] }))}>
                    {t("pick.clear")}
                  </button>
                </span>
              </div>

              <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border" aria-label={t("sty.services")}>
                {shown.length === 0 ? (
                  <li className="px-3 py-6 text-center text-sm text-muted-foreground">{t("pick.noMatch")}</li>
                ) : (
                  shown.map((s) => {
                    const id = `svc-${s.id.replace(/\W+/g, "-")}`;
                    return (
                      <li key={s.id}>
                        <label htmlFor={id} className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-accent/50">
                          <input
                            id={id}
                            type="checkbox"
                            checked={draft.serviceIds.includes(s.id)}
                            onChange={() => toggle(s.id)}
                            className="h-4 w-4 accent-primary"
                          />
                          <span className="flex-1">{s.name}</span>
                          <span className="text-xs text-muted-foreground">{s.durationMinutes} {t("svc.min")}</span>
                        </label>
                      </li>
                    );
                  })
                )}
              </ul>
            </>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button type="button" onClick={done}>
              {t("pick.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
