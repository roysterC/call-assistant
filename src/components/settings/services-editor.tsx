"use client";

/**
 * The price list (src/lib/catalogue.ts): service categories, each holding
 * its services, and the services in no category under them. A service is
 * one thing a client books, with its own length, from-price and
 * description; it sits in one category or none.
 *
 * A service opens in a drawer with every part of it in one place (a sheet
 * from the bottom on a phone); a category in a smaller one, for its name and
 * its colour in the diary. Rows added here carry a temporary id until the
 * page's Save, which gives them their real ones.
 *
 * `readOnly` (a team member): the drawers still open, to read, with nothing
 * in them that changes anything.
 */

import { useState, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronRight, Plus, Trash2 } from "lucide-react";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { Dialog, DialogContent, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { SwitchRow } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useT } from "@/components/providers/language-provider";
import { formatMoneyShort, minorToInput, parseMoney } from "@/lib/money";
import { REBOOK_WEEKS_MAX } from "@/lib/salon-config";
import { nextGroupColour, OTHER_COLOUR, parseColour } from "@/lib/colour";
import {
  clashingNames,
  DESCRIPTION_MAX,
  MINUTES_MAX,
  NAME_MAX,
  newId,
  type Catalogue,
  type CatalogueCategory,
  type CatalogueService,
} from "@/lib/catalogue";
import { cn } from "@/lib/utils";

type T = ReturnType<typeof useT>["t"];

/** "45 min", "1h 15". */
export function serviceLength(min: number): string {
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return min % 60 ? `${h}h ${min % 60}` : `${h}h`;
}

/** A drawer down the right on a wide screen, a sheet from the bottom on a phone. */
const DRAWER = "md:m-0 md:ml-auto md:h-dvh md:max-h-dvh md:w-[460px] md:max-w-none md:rounded-none";
const label = "text-xs font-semibold text-muted-foreground";
const box =
  "h-11 w-full min-w-0 rounded-[10px] border-[1.5px] border-tea-green-600 bg-card px-2.5 text-base placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";

const colourOf = (c: CatalogueCategory | undefined) => parseColour(c?.colour) ?? OTHER_COLOUR;

/** A new service: in the category given, as long as the last one there. */
export function blankService(catalogue: Catalogue, categoryId: string | null): CatalogueService {
  const last = catalogue.services.filter((s) => s.categoryId === categoryId).at(-1);
  return {
    id: newId(),
    categoryId,
    name: "",
    durationMinutes: last?.durationMinutes ?? 45,
    priceMinor: null,
    requiresPatchTest: false,
    description: "",
    bookableOnline: true,
    rebookWeeks: null,
    rebookServiceId: null,
  };
}

/** The list with one service moved a place up or down among those of its category. */
function moveService(catalogue: Catalogue, id: string, by: -1 | 1): Catalogue {
  const s = catalogue.services.find((x) => x.id === id);
  if (!s) return catalogue;
  const same = catalogue.services.filter((x) => x.categoryId === s.categoryId);
  const at = same.indexOf(s);
  const other = same[at + by];
  if (!other) return catalogue;
  const services = [...catalogue.services];
  const i = services.indexOf(s);
  const j = services.indexOf(other);
  [services[i], services[j]] = [services[j], services[i]];
  return { ...catalogue, services };
}

function moveCategory(catalogue: Catalogue, id: string, by: -1 | 1): Catalogue {
  const i = catalogue.categories.findIndex((c) => c.id === id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= catalogue.categories.length) return catalogue;
  const categories = [...catalogue.categories];
  [categories[i], categories[j]] = [categories[j], categories[i]];
  return { ...catalogue, categories };
}

export function ServicesEditor({
  value,
  onChange,
  update,
  rebook = false,
  importer,
  readOnly = false,
}: {
  value: Catalogue;
  onChange: (next: Catalogue) => void;
  /**
   * A change made to the list as it is when it runs (not as it was when
   * this was drawn). Given, a deleted service or category offers Undo.
   */
  update?: (change: (now: Catalogue) => Catalogue) => void;
  /** Show when each is due again, for rebooking texts (src/lib/rebook.ts). */
  rebook?: boolean;
  /** "Fill from a photo" (services-import.tsx), beside Add service. */
  importer?: ReactNode;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const { notify } = useDialogs();
  const [open, setOpen] = useState<{ type: "service" | "category"; id: string } | null>(null);

  const openService = open?.type === "service" ? (value.services.find((s) => s.id === open.id) ?? null) : null;
  const openCategory = open?.type === "category" ? (value.categories.find((c) => c.id === open.id) ?? null) : null;
  const clashes = clashingNames(value);

  const setService = (next: CatalogueService) => onChange({ ...value, services: value.services.map((s) => (s.id === next.id ? next : s)) });
  const setCategory = (next: CatalogueCategory) => onChange({ ...value, categories: value.categories.map((c) => (c.id === next.id ? next : c)) });

  function addService(categoryId: string | null) {
    const s = blankService(value, categoryId);
    onChange({ ...value, services: [...value.services, s] });
    setOpen({ type: "service", id: s.id });
  }

  function addCategory() {
    const c: CatalogueCategory = { id: newId(), name: "", colour: nextGroupColour(value.categories.map((x) => x.colour)) };
    onChange({ ...value, categories: [...value.categories, c] });
    setOpen({ type: "category", id: c.id });
  }

  /** Closed with nothing typed in it: a row just added goes again. */
  function close() {
    if (openService && !openService.name.trim()) {
      onChange({ ...value, services: value.services.filter((s) => s.id !== openService.id) });
    } else if (openCategory && !openCategory.name.trim()) {
      const used = value.services.some((s) => s.categoryId === openCategory.id);
      if (used) setCategory({ ...openCategory, name: t("catalogue.newCategory") });
      else onChange({ ...value, categories: value.categories.filter((c) => c.id !== openCategory.id) });
    }
    setOpen(null);
  }

  /** Gone from the list, with a moment to put it back where it was. */
  function deleteService(s: CatalogueService) {
    const at = value.services.findIndex((x) => x.id === s.id);
    onChange({
      ...value,
      // Whatever was rebooked as it is rebooked as itself again.
      services: value.services.filter((x) => x.id !== s.id).map((x) => (x.rebookServiceId === s.id ? { ...x, rebookServiceId: null } : x)),
    });
    setOpen(null);
    if (!update || !s.name.trim()) return;
    notify(t("catalogue.serviceDeleted", { name: s.name }), "success", {
      label: t("menu.undo"),
      onClick: () =>
        update((now) => {
          if (now.services.some((x) => x.id === s.id)) return now;
          const services = [...now.services];
          // Its category may have gone since: it comes back in none.
          const back = s.categoryId && !now.categories.some((c) => c.id === s.categoryId) ? { ...s, categoryId: null } : s;
          services.splice(Math.min(at, services.length), 0, back);
          return { ...now, services };
        }),
    });
  }

  /** A category gone: its services stay, in no category. */
  function deleteCategory(c: CatalogueCategory) {
    const at = value.categories.findIndex((x) => x.id === c.id);
    const members = value.services.filter((s) => s.categoryId === c.id).map((s) => s.id);
    onChange({
      categories: value.categories.filter((x) => x.id !== c.id),
      services: value.services.map((s) => (s.categoryId === c.id ? { ...s, categoryId: null } : s)),
    });
    setOpen(null);
    if (!update || !c.name.trim()) return;
    notify(t("catalogue.categoryDeleted", { name: c.name }), "success", {
      label: t("menu.undo"),
      onClick: () =>
        update((now) => {
          if (now.categories.some((x) => x.id === c.id)) return now;
          const categories = [...now.categories];
          categories.splice(Math.min(at, categories.length), 0, c);
          // Its services back in it, unless they have been put in another since.
          const services = now.services.map((s) => (members.includes(s.id) && s.categoryId === null ? { ...s, categoryId: c.id } : s));
          return { categories, services };
        }),
    });
  }

  const loose = value.services.filter((s) => !s.categoryId || !value.categories.some((c) => c.id === s.categoryId));
  const sections: Array<{ category: CatalogueCategory | null; services: CatalogueService[] }> = [
    ...value.categories.map((c) => ({ category: c, services: value.services.filter((s) => s.categoryId === c.id) })),
    ...(loose.length ? [{ category: null, services: loose }] : []),
  ];

  return (
    <div className="space-y-4">
      {!readOnly && (
        <div className={cn("grid gap-2.5 md:max-w-[29rem]", importer ? "grid-cols-2" : "md:max-w-56")}>
          {importer}
          <button
            type="button"
            onClick={() => addService(value.categories.at(-1)?.id ?? null)}
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("catalogue.addService")}
          </button>
        </div>
      )}

      {value.services.length === 0 && value.categories.length === 0 && <p className="text-sm text-muted-foreground">{t("catalogue.empty")}</p>}

      {sections.map(({ category, services }) => (
        <section key={category?.id ?? "none"} className="overflow-hidden rounded-2xl border border-border bg-card">
          {category ? (
            <button
              type="button"
              onClick={() => setOpen({ type: "category", id: category.id })}
              aria-label={t("catalogue.editCategory", { name: category.name || t("catalogue.newCategory") })}
              className="flex w-full items-center gap-2.5 bg-tea-green-900/60 px-4 py-3 text-left transition-colors hover:bg-tea-green-900"
            >
              <span className="h-[11px] w-[11px] shrink-0 rounded-[3px]" style={{ background: colourOf(category) }} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-[0.95rem] font-semibold", !category.name && "text-muted-foreground")}>
                  {category.name || t("catalogue.newCategory")}
                </span>
                <span className="block truncate text-xs text-muted-foreground">{t("catalogue.servicesN", { n: services.length })}</span>
              </span>
              <span className="flex shrink-0 items-center text-[13px] font-semibold text-tea-green-200">
                {readOnly ? t("menu.view") : t("menu.edit")}
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </span>
            </button>
          ) : (
            <div className="flex items-center gap-2.5 bg-tea-green-900/60 px-4 py-3">
              <span className="h-[11px] w-[11px] shrink-0 rounded-[3px]" style={{ background: OTHER_COLOUR }} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-[0.95rem] font-semibold">{t("catalogue.noCategory")}</span>
            </div>
          )}
          <ul>
            {services.map((s) => (
              <li key={s.id} className="border-t border-tea-green-900">
                <button
                  type="button"
                  onClick={() => setOpen({ type: "service", id: s.id })}
                  aria-label={t("catalogue.editService", { name: s.name || t("menu.newService") })}
                  className="flex min-h-[46px] w-full items-center gap-2.5 px-4 py-2 text-left transition-colors hover:bg-tea-green-900"
                >
                  <span className="min-w-0 flex-1">
                    <span className={cn("block truncate text-sm font-medium", !s.name && "text-muted-foreground")}>{s.name || t("catalogue.newService")}</span>
                    {s.description && <span className="block truncate text-xs text-muted-foreground">{s.description}</span>}
                  </span>
                  <span className="w-16 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums">{serviceLength(s.durationMinutes)}</span>
                  <span className={cn("w-16 shrink-0 text-right text-sm font-semibold tabular-nums", s.priceMinor === null && "text-[13px] text-primary")}>
                    {s.priceMinor === null ? t("svc.setPrice") : formatMoneyShort(s.priceMinor)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {!readOnly && (
            <button
              type="button"
              onClick={() => addService(category?.id ?? null)}
              className="flex h-11 w-full items-center gap-1 border-t border-tea-green-900 px-4 text-[13px] font-semibold text-tea-green-200 hover:underline"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {category?.name ? t("catalogue.addServiceIn", { name: category.name }) : t("catalogue.addService")}
            </button>
          )}
        </section>
      ))}

      {!readOnly && (
        <button
          type="button"
          onClick={addCategory}
          className="flex h-11 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-sm font-semibold hover:bg-tea-green-900"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("catalogue.addCategory")}
        </button>
      )}

      {clashes.length > 0 && (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-semibold text-red-800">
          {t("catalogue.clash", { names: clashes.join("; ") })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("catalogue.help")}</p>

      <Dialog open={openService !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent className={cn("gap-0 scroll-pb-36 p-0 sm:max-w-[28rem]", PHONE_SHEET, DRAWER)}>
          {openService && (
            <ServiceFields
              service={openService}
              catalogue={value}
              rebook={rebook}
              readOnly={readOnly}
              onChange={setService}
              onMove={(by) => onChange(moveService(value, openService.id, by))}
              onDelete={() => deleteService(openService)}
              onClose={close}
              t={t}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={openCategory !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent className={cn("gap-0 p-0 sm:max-w-[26rem]", PHONE_SHEET)}>
          {openCategory && (
            <CategoryFields
              category={openCategory}
              count={value.services.filter((s) => s.categoryId === openCategory.id).length}
              readOnly={readOnly}
              onChange={setCategory}
              onMove={(by) => onChange(moveCategory(value, openCategory.id, by))}
              onDelete={() => deleteCategory(openCategory)}
              onClose={close}
              t={t}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** A price typed as the person types it, read into pence as they type. */
function MoneyBox({ minor, onChange, label: aria }: { minor: number | null; onChange: (minor: number | null) => void; label: string }) {
  const [text, setText] = useState(minorToInput(minor));
  // A price changed from outside (Undo, a photo filled in): shown, unless it
  // is just what is being typed ("12." is 1200 too, and stays as typed).
  const [seen, setSeen] = useState(minor);
  if (minor !== seen) {
    setSeen(minor);
    if (parseMoney(text) !== minor) setText(minorToInput(minor));
  }
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted-foreground">£</span>
      <input
        inputMode="decimal"
        value={text}
        placeholder="—"
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseMoney(e.target.value));
        }}
        aria-label={aria}
        className={cn(box, "pl-6 tabular-nums")}
      />
    </span>
  );
}

function MinutesBox({ minutes, onChange, label: aria }: { minutes: number; onChange: (m: number) => void; label: string }) {
  return (
    <input
      inputMode="numeric"
      value={minutes || ""}
      placeholder="0"
      onChange={(e) => {
        const n = Math.round(Number(e.target.value.replace(/\D/g, "")));
        if (Number.isFinite(n)) onChange(Math.min(n, MINUTES_MAX));
      }}
      aria-label={aria}
      className={cn(box, "text-right tabular-nums")}
    />
  );
}

/** Up and down a place, for the order clients and the desk see. */
function MoveButtons({ onMove, t }: { onMove: (by: -1 | 1) => void; t: T }) {
  const cls = "flex h-11 flex-1 items-center justify-center gap-1.5 rounded-xl border border-border bg-card text-[13px] font-semibold hover:bg-tea-green-900";
  return (
    <div className="flex gap-2">
      <button type="button" onClick={() => onMove(-1)} className={cls}>
        <ArrowUp className="h-4 w-4" aria-hidden="true" />
        {t("catalogue.moveUp")}
      </button>
      <button type="button" onClick={() => onMove(1)} className={cls}>
        <ArrowDown className="h-4 w-4" aria-hidden="true" />
        {t("catalogue.moveDown")}
      </button>
    </div>
  );
}

/** Done, and Delete under it; or, for a team member, that only the owner can change this. */
function DrawerFoot({ readOnly, onClose, onDelete, deleteLabel, t }: { readOnly: boolean; onClose: () => void; onDelete: () => void; deleteLabel: string; t: T }) {
  return (
    <div className="sticky -bottom-5 z-10 -mx-[18px] -mb-5 mt-auto flex flex-col gap-1 bg-popover px-[18px] pb-5 pt-2 md:-mx-6 md:px-6">
      {readOnly ? (
        <p className="text-center text-xs text-muted-foreground">{t("settings.ownerOnly")}</p>
      ) : (
        <>
          <button type="button" onClick={onClose} className="h-[52px] rounded-[14px] bg-primary text-base font-semibold text-primary-foreground md:h-11 md:text-[0.95rem]">
            {t("svc.done")}
          </button>
          <p className="text-center text-xs text-muted-foreground">{t("menu.saveAfter")}</p>
          <button type="button" onClick={onDelete} className="flex h-11 items-center justify-center gap-1.5 text-sm font-semibold text-red-700">
            <Trash2 className="h-4 w-4" aria-hidden="true" />
            {deleteLabel}
          </button>
        </>
      )}
    </div>
  );
}

function ServiceFields({
  service: s,
  catalogue,
  rebook,
  readOnly,
  onChange,
  onMove,
  onDelete,
  onClose,
  t,
}: {
  service: CatalogueService;
  catalogue: Catalogue;
  rebook: boolean;
  readOnly: boolean;
  onChange: (next: CatalogueService) => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  onClose: () => void;
  t: T;
}) {
  const set = (patch: Partial<CatalogueService>) => onChange({ ...s, ...patch });
  const category = catalogue.categories.find((c) => c.id === s.categoryId);
  const others = catalogue.services.filter((o) => o.id !== s.id && o.name.trim());
  const weeks = s.rebookWeeks ?? 0;
  const name = s.name || t("catalogue.newService");

  return (
    // min-w-0: inside the dialog's grid, so a long name truncates rather than widening the sheet.
    <fieldset disabled={readOnly} className="flex min-h-full min-w-0 flex-col gap-5 px-[18px] pb-5 pt-3 md:px-6 md:pt-5">
      <div className="mx-auto h-1.5 w-10 rounded-full bg-tea-green-700 md:hidden" aria-hidden="true" />
      <div className="flex min-w-0 items-center gap-2.5 pr-12">
        <span className="h-3.5 w-3.5 shrink-0 rounded-[4px]" style={{ background: colourOf(category) }} aria-hidden="true" />
        <DialogTitle className="min-w-0 truncate font-heading text-xl font-semibold">{name}</DialogTitle>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("svc.name")}</span>
        <input data-service-name autoFocus={!s.name} value={s.name} maxLength={NAME_MAX} onChange={(e) => set({ name: e.target.value })} placeholder={t("catalogue.namePlaceholder")} className={box} />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("catalogue.category")}</span>
        <select value={s.categoryId ?? ""} onChange={(e) => set({ categoryId: e.target.value || null })} className={box}>
          <option value="">{t("catalogue.noCategory")}</option>
          {catalogue.categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name || t("catalogue.newCategory")}
            </option>
          ))}
        </select>
      </label>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t("menu.colLength")}</span>
          <MinutesBox minutes={s.durationMinutes} onChange={(durationMinutes) => set({ durationMinutes })} label={`${name}: ${t("menu.colLength")}`} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t("svc.priceFrom")}</span>
          <MoneyBox minor={s.priceMinor} onChange={(priceMinor) => set({ priceMinor })} label={`${name}: ${t("svc.price")}`} />
        </label>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("catalogue.description")}</span>
        <Textarea
          rows={3}
          maxLength={DESCRIPTION_MAX}
          value={s.description}
          placeholder={t("catalogue.descriptionPlaceholder")}
          onChange={(e) => set({ description: e.target.value })}
          className="min-h-[5rem] resize-none"
        />
        <span className="flex justify-between text-xs text-muted-foreground">
          <span>{t("catalogue.descriptionHint")}</span>
          <span className="tabular-nums">
            {s.description.length}/{DESCRIPTION_MAX}
          </span>
        </span>
      </label>

      <SwitchRow
        checked={s.requiresPatchTest}
        onChange={(requiresPatchTest) => set({ requiresPatchTest })}
        label={t("catalogue.patchTest")}
        hint={t("catalogue.patchTestHint")}
      />

      {rebook && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-tea-green-900 px-3.5 py-3">
          <span className={label}>{t("menu.rebookTitle")}</span>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13.5px]">
            <span className="inline-flex items-center rounded-[11px] border-[1.5px] border-tea-green-600 bg-card">
              <button
                type="button"
                onClick={() => set({ rebookWeeks: weeks > 1 ? weeks - 1 : null, ...(weeks > 1 ? {} : { rebookServiceId: null }) })}
                disabled={!weeks}
                aria-label={t("svc.fewerWeeks")}
                className="h-9 w-9 text-lg disabled:opacity-35"
              >
                −
              </button>
              <span className="min-w-14 text-center font-bold tabular-nums">{weeks ? t("svc.weeksN", { n: weeks }) : t("svc.off")}</span>
              <button
                type="button"
                onClick={() => set({ rebookWeeks: Math.min(REBOOK_WEEKS_MAX, weeks + 1) })}
                disabled={weeks >= REBOOK_WEEKS_MAX}
                aria-label={t("svc.moreWeeks")}
                className="h-9 w-9 text-lg disabled:opacity-35"
              >
                +
              </button>
            </span>
            {weeks > 0 && others.length > 0 && (
              <select
                value={s.rebookServiceId ?? ""}
                onChange={(e) => set({ rebookServiceId: e.target.value || null })}
                aria-label={t("svc.rebookAs", { name })}
                className="h-9 w-full rounded-[10px] border-[1.5px] border-tea-green-600 bg-card px-2 text-[13px]"
              >
                <option value="">{t("menu.sameKind")}</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <span className="text-xs text-muted-foreground">{t("svc.rebookHelp")}</span>
        </div>
      )}

      {!readOnly && <MoveButtons onMove={onMove} t={t} />}

      <DrawerFoot readOnly={readOnly} onClose={onClose} onDelete={onDelete} deleteLabel={t("catalogue.deleteService")} t={t} />
    </fieldset>
  );
}

function CategoryFields({
  category: c,
  count,
  readOnly,
  onChange,
  onMove,
  onDelete,
  onClose,
  t,
}: {
  category: CatalogueCategory;
  count: number;
  readOnly: boolean;
  onChange: (next: CatalogueCategory) => void;
  onMove: (by: -1 | 1) => void;
  onDelete: () => void;
  onClose: () => void;
  t: T;
}) {
  return (
    <fieldset disabled={readOnly} className="flex min-w-0 flex-col gap-4 px-[18px] pb-5 pt-3 md:px-6 md:pt-5">
      <div className="mx-auto h-1.5 w-10 rounded-full bg-tea-green-700 md:hidden" aria-hidden="true" />
      <DialogTitle className="truncate pr-12 font-heading text-xl font-semibold">{c.name || t("catalogue.newCategory")}</DialogTitle>
      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("catalogue.categoryName")}</span>
        <input autoFocus={!c.name} value={c.name} maxLength={NAME_MAX} onChange={(e) => onChange({ ...c, name: e.target.value })} placeholder={t("price.exampleGroup")} className={box} />
      </label>
      <div className="flex flex-col gap-2">
        <span className={label}>{t("svc.colour")}</span>
        <label className="flex h-11 w-full cursor-pointer items-center gap-3 rounded-xl border-[1.5px] border-tea-green-700 bg-card px-3 hover:border-tea-green-400 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <input
            type="color"
            value={colourOf(c)}
            onChange={(e) => onChange({ ...c, colour: e.target.value })}
            aria-label={t("svc.colour")}
            className="h-7 w-10 shrink-0 cursor-pointer rounded-md border-0 bg-transparent p-0"
          />
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{t("svc.colourPick")}</span>
          <span className="font-mono text-xs text-muted-foreground">{colourOf(c)}</span>
        </label>
      </div>
      {!readOnly && <MoveButtons onMove={onMove} t={t} />}
      {count > 0 && <p className="text-xs text-muted-foreground">{t("catalogue.deleteCategoryHint", { n: count })}</p>}
      <DrawerFoot readOnly={readOnly} onClose={onClose} onDelete={onDelete} deleteLabel={t("catalogue.deleteCategory")} t={t} />
    </fieldset>
  );
}
