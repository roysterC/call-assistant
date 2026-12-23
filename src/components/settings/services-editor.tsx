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
 * Services and categories are put in order by dragging them by their
 * handle (mouse or finger), or with the arrow keys on a focused handle. A
 * service dragged into another category moves to it.
 *
 * `readOnly` (a team member): the drawers still open, to read, with nothing
 * in them that changes anything.
 */

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { ChevronRight, GripVertical, Plus, Trash2 } from "lucide-react";
import { useDialogs } from "@/components/providers/dialogs-provider";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  PHONE_SHEET,
} from "@/components/ui/dialog";
import { SwitchRow } from "@/components/ui/switch";
import { SERVICE_DEPOSIT_RULES, serviceDepositRule } from "@/lib/deposits/rules";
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
  placeCategory,
  placeService,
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
const DRAWER =
  "md:m-0 md:ml-auto md:h-dvh md:max-h-dvh md:w-[460px] md:max-w-none md:rounded-none";
const label = "text-xs font-semibold text-muted-foreground";
const box =
  "h-11 w-full min-w-0 rounded-[10px] border-[1.5px] border-tea-green-600 bg-card px-2.5 text-base placeholder:text-muted-foreground focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";

const colourOf = (c: CatalogueCategory | undefined) =>
  parseColour(c?.colour) ?? OTHER_COLOUR;

/** A new service: in the category given, as long as the last one there. */
export function blankService(
  catalogue: Catalogue,
  categoryId: string | null,
): CatalogueService {
  const last = catalogue.services
    .filter((s) => s.categoryId === categoryId)
    .at(-1);
  return {
    id: newId(),
    categoryId,
    name: "",
    durationMinutes: last?.durationMinutes ?? 45,
    priceMinor: null,
    requiresPatchTest: false,
    description: "",
    bookableOnline: true,
    enquireOnline: false,
    rebookWeeks: null,
    rebookServiceId: null,
    depositRule: "salon",
    depositFixedMinor: null,
  };
}

/** What is being dragged, and where it would land if let go now. */
type Drag =
  | {
      kind: "service";
      id: string;
      to: { categoryId: string | null; beforeId: string | null } | null;
    }
  | { kind: "category"; id: string; to: { beforeId: string | null } | null };

/** How near the top or bottom of the screen a drag starts it scrolling, in pixels. */
const EDGE = 64;
/** Pixels a frame, up to 18 right at the edge. */
const speed = (into: number) => Math.ceil((Math.min(into, EDGE) / EDGE) * 18);

/** What scrolls when a drag reaches the edge: the nearest scrolling box, or the page. */
function scrollerOf(el: HTMLElement): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (
      (overflowY === "auto" || overflowY === "scroll") &&
      at.scrollHeight > at.clientHeight
    )
      return at;
  }
  return (
    (document.scrollingElement as HTMLElement | null) ??
    document.documentElement
  );
}

/** Below the middle of a box: the drop lands after it. */
const below = (el: Element, y: number) => {
  const r = el.getBoundingClientRect();
  return y > r.top + r.height / 2;
};

export function ServicesEditor({
  value,
  onChange,
  update,
  rebook = false,
  deposits = false,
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
  /** Show each one's deposit: the salon takes them (src/lib/deposits). */
  deposits?: boolean;
  /** "Fill from a photo" (services-import.tsx), beside Add service. */
  importer?: ReactNode;
  readOnly?: boolean;
}) {
  const { t } = useT();
  const { notify } = useDialogs();
  const [open, setOpen] = useState<{
    type: "service" | "category";
    id: string;
  } | null>(null);

  const openService =
    open?.type === "service"
      ? (value.services.find((s) => s.id === open.id) ?? null)
      : null;
  const openCategory =
    open?.type === "category"
      ? (value.categories.find((c) => c.id === open.id) ?? null)
      : null;
  const clashes = clashingNames(value);
  const [drag, setDrag] = useState<Drag | null>(null);
  /** Where the pointer is while dragging, and what scrolls under it. */
  const pointer = useRef<{
    x: number;
    y: number;
    scroller: HTMLElement;
  } | null>(null);
  /** The drop target as the list scrolls under a pointer held still. */
  const retarget = useRef<(d: Drag, x: number, y: number) => Drag["to"]>(
    () => null,
  );
  const dragging = drag ? `${drag.kind}:${drag.id}` : null;

  // Held near the top or bottom of the screen, the page scrolls, faster
  // the closer to the edge, and the drop target follows what is now under it.
  useEffect(() => {
    if (!dragging) return;
    let frame = 0;
    const step = () => {
      const p = pointer.current;
      if (p) {
        const box =
          p.scroller === document.scrollingElement
            ? { top: 0, bottom: window.innerHeight }
            : p.scroller.getBoundingClientRect();
        const top = Math.max(box.top, 0);
        const bottom = Math.min(box.bottom, window.innerHeight);
        const by =
          p.y < top + EDGE
            ? -speed(top + EDGE - p.y)
            : p.y > bottom - EDGE
              ? speed(p.y - (bottom - EDGE))
              : 0;
        if (by) {
          const before = p.scroller.scrollTop;
          p.scroller.scrollTop += by;
          if (p.scroller.scrollTop !== before)
            setDrag((d) =>
              d ? ({ ...d, to: retarget.current(d, p.x, p.y) } as Drag) : d,
            );
        }
      }
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frame);
      pointer.current = null;
    };
  }, [dragging]);

  const setService = (next: CatalogueService) =>
    onChange({
      ...value,
      services: value.services.map((s) => (s.id === next.id ? next : s)),
    });
  const setCategory = (next: CatalogueCategory) =>
    onChange({
      ...value,
      categories: value.categories.map((c) => (c.id === next.id ? next : c)),
    });

  function addService(categoryId: string | null) {
    const s = blankService(value, categoryId);
    onChange({ ...value, services: [...value.services, s] });
    setOpen({ type: "service", id: s.id });
  }

  function addCategory() {
    const c: CatalogueCategory = {
      id: newId(),
      name: "",
      colour: nextGroupColour(value.categories.map((x) => x.colour)),
    };
    onChange({ ...value, categories: [...value.categories, c] });
    setOpen({ type: "category", id: c.id });
  }

  /** Closed with nothing typed in it: a row just added goes again. */
  function close() {
    if (openService && !openService.name.trim()) {
      onChange({
        ...value,
        services: value.services.filter((s) => s.id !== openService.id),
      });
    } else if (openCategory && !openCategory.name.trim()) {
      const used = value.services.some((s) => s.categoryId === openCategory.id);
      if (used)
        setCategory({ ...openCategory, name: t("catalogue.newCategory") });
      else
        onChange({
          ...value,
          categories: value.categories.filter((c) => c.id !== openCategory.id),
        });
    }
    setOpen(null);
  }

  /** Gone from the list, with a moment to put it back where it was. */
  function deleteService(s: CatalogueService) {
    const at = value.services.findIndex((x) => x.id === s.id);
    onChange({
      ...value,
      // Whatever was rebooked as it is rebooked as itself again.
      services: value.services
        .filter((x) => x.id !== s.id)
        .map((x) =>
          x.rebookServiceId === s.id ? { ...x, rebookServiceId: null } : x,
        ),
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
          const back =
            s.categoryId && !now.categories.some((c) => c.id === s.categoryId)
              ? { ...s, categoryId: null }
              : s;
          services.splice(Math.min(at, services.length), 0, back);
          return { ...now, services };
        }),
    });
  }

  /** A category gone: its services stay, in no category. */
  function deleteCategory(c: CatalogueCategory) {
    const at = value.categories.findIndex((x) => x.id === c.id);
    const members = value.services
      .filter((s) => s.categoryId === c.id)
      .map((s) => s.id);
    onChange({
      categories: value.categories.filter((x) => x.id !== c.id),
      services: value.services.map((s) =>
        s.categoryId === c.id ? { ...s, categoryId: null } : s,
      ),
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
          const services = now.services.map((s) =>
            members.includes(s.id) && s.categoryId === null
              ? { ...s, categoryId: c.id }
              : s,
          );
          return { categories, services };
        }),
    });
  }

  const loose = value.services.filter(
    (s) =>
      !s.categoryId || !value.categories.some((c) => c.id === s.categoryId),
  );
  const sections: Array<{
    category: CatalogueCategory | null;
    services: CatalogueService[];
  }> = [
    ...value.categories.map((c) => ({
      category: c,
      services: value.services.filter((s) => s.categoryId === c.id),
    })),
    ...(loose.length ? [{ category: null, services: loose }] : []),
  ];

  const sectionKey = (id: string | null) => id ?? "";

  /** Where the dragged row would land, from what is under the pointer. */
  function targetAt(d: Drag, x: number, y: number): Drag["to"] {
    const el = document.elementFromPoint(x, y);
    const section = el?.closest<HTMLElement>("[data-section]");
    if (!section) return d.to;
    const sectionId = section.dataset.section || null;
    const inSection = sections.find(
      (x) => (x.category?.id ?? null) === sectionId,
    );
    if (!inSection) return d.to;
    if (d.kind === "category") {
      // The services in no category always come last.
      if (!sectionId) return { beforeId: null };
      if (sectionId === d.id) return d.to;
      if (!below(section, y)) return { beforeId: sectionId };
      const rest = value.categories.filter((c) => c.id !== d.id);
      return {
        beforeId:
          rest[rest.findIndex((c) => c.id === sectionId) + 1]?.id ?? null,
      };
    }
    const rest = inSection.services.filter((s) => s.id !== d.id);
    const row = el?.closest<HTMLElement>("[data-service]");
    if (!row) {
      // Over the category's own heading: to the top of it; elsewhere in it, to its end.
      const head = el?.closest("[data-section-head]");
      return {
        categoryId: sectionId,
        beforeId: head ? (rest[0]?.id ?? null) : null,
      };
    }
    const rowId = row.dataset.service!;
    if (rowId === d.id)
      return (
        d.to ?? {
          categoryId: sectionId,
          beforeId:
            rest[inSection.services.findIndex((s) => s.id === d.id)]?.id ??
            null,
        }
      );
    const at = rest.findIndex((s) => s.id === rowId);
    return {
      categoryId: sectionId,
      beforeId: below(row, y) ? (rest[at + 1]?.id ?? null) : rowId,
    };
  }

  useEffect(() => {
    retarget.current = targetAt;
  });

  function dropped(d: Drag) {
    if (!d.to) return;
    if (d.kind === "service")
      onChange(placeService(value, d.id, d.to.categoryId, d.to.beforeId));
    else onChange(placeCategory(value, d.id, d.to.beforeId));
  }

  /** Handlers for one drag handle. */
  function handle(kind: Drag["kind"], id: string) {
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        pointer.current = {
          x: e.clientX,
          y: e.clientY,
          scroller: scrollerOf(e.currentTarget),
        };
        setDrag({ kind, id, to: null } as Drag);
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        if (!drag || drag.id !== id) return;
        if (pointer.current) {
          pointer.current.x = e.clientX;
          pointer.current.y = e.clientY;
        }
        const to = targetAt(drag, e.clientX, e.clientY);
        setDrag({ ...drag, to } as Drag);
      },
      onPointerUp() {
        if (drag?.id === id) dropped(drag);
        setDrag(null);
      },
      onPointerCancel() {
        setDrag(null);
      },
      onKeyDown(e: KeyboardEvent<HTMLElement>) {
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
        e.preventDefault();
        const up = e.key === "ArrowUp";
        if (kind === "category") {
          const i = value.categories.findIndex((c) => c.id === id);
          const before = up ? value.categories[i - 1] : value.categories[i + 2];
          if (up && !before) return;
          onChange(placeCategory(value, id, before?.id ?? null));
          return;
        }
        const s = value.services.find((x) => x.id === id);
        if (!s) return;
        const same = value.services.filter(
          (x) => x.categoryId === s.categoryId,
        );
        const i = same.indexOf(s);
        if (up ? i === 0 : i === same.length - 1) return;
        onChange(
          placeService(
            value,
            id,
            s.categoryId,
            (up ? same[i - 1] : same[i + 2])?.id ?? null,
          ),
        );
      },
    };
  }

  const grip = (kind: Drag["kind"], id: string, name: string) =>
    readOnly ? null : (
      <span
        role="button"
        tabIndex={0}
        aria-label={t("catalogue.drag", { name })}
        {...handle(kind, id)}
        className="flex w-9 shrink-0 cursor-grab touch-none items-center justify-center self-stretch text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
      >
        <GripVertical className="h-4 w-4" aria-hidden="true" />
      </span>
    );

  const bar = (
    <div className="mx-4 h-0.5 rounded-full bg-primary" aria-hidden="true" />
  );
  const serviceDrop = drag?.kind === "service" ? drag.to : null;
  const categoryDrop = drag?.kind === "category" ? drag.to : null;

  return (
    <div className="space-y-4">
      {!readOnly && (
        <div
          className={cn(
            "grid grid-cols-2 gap-2.5",
            importer ? "md:max-w-[44rem] md:grid-cols-3" : "md:max-w-[29rem]",
          )}
        >
          {importer && (
            <div className="col-span-2 grid md:col-span-1">{importer}</div>
          )}
          <button
            type="button"
            onClick={() => addService(value.categories.at(-1)?.id ?? null)}
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-bold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("catalogue.addService")}
          </button>
          <button
            type="button"
            onClick={addCategory}
            className="flex h-11 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3 text-sm font-semibold transition-colors hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("catalogue.addCategory")}
          </button>
        </div>
      )}

      {value.services.length === 0 && value.categories.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("catalogue.empty")}</p>
      )}

      {sections.map(({ category, services }) => (
        <div key={category?.id ?? "none"} className="space-y-4">
          {categoryDrop &&
            (categoryDrop.beforeId === (category?.id ?? null) ||
              (!category && categoryDrop.beforeId === null)) &&
            bar}
          <section
            data-section={sectionKey(category?.id ?? null)}
            className={cn(
              "overflow-hidden rounded-2xl border border-border bg-card",
              drag?.kind === "category" &&
                drag.id === category?.id &&
                "opacity-50",
            )}
          >
            {category ? (
              <div
                data-section-head
                className="flex items-stretch bg-tea-green-900/60"
              >
                {grip(
                  "category",
                  category.id,
                  category.name || t("catalogue.newCategory"),
                )}
                <button
                  type="button"
                  onClick={() => setOpen({ type: "category", id: category.id })}
                  aria-label={t("catalogue.editCategory", {
                    name: category.name || t("catalogue.newCategory"),
                  })}
                  className={cn(
                    "flex min-w-0 flex-1 items-center gap-2.5 py-3 pr-4 text-left transition-colors hover:bg-tea-green-900",
                    readOnly && "pl-4",
                  )}
                >
                  <span
                    className="h-[11px] w-[11px] shrink-0 rounded-[3px]"
                    style={{ background: colourOf(category) }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={cn(
                        "block truncate text-[0.95rem] font-semibold",
                        !category.name && "text-muted-foreground",
                      )}
                    >
                      {category.name || t("catalogue.newCategory")}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {t("catalogue.servicesN", { n: services.length })}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center text-[13px] font-semibold text-tea-green-200">
                    {readOnly ? t("menu.view") : t("menu.edit")}
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </span>
                </button>
              </div>
            ) : (
              <div
                data-section-head
                className="flex items-center gap-2.5 bg-tea-green-900/60 px-4 py-3"
              >
                <span
                  className="h-[11px] w-[11px] shrink-0 rounded-[3px]"
                  style={{ background: OTHER_COLOUR }}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate text-[0.95rem] font-semibold">
                  {t("catalogue.noCategory")}
                </span>
              </div>
            )}
            <ul>
              {services.map((s) => (
                <li
                  key={s.id}
                  data-service={s.id}
                  className={cn(
                    "border-t border-tea-green-900",
                    drag?.kind === "service" &&
                      drag.id === s.id &&
                      "opacity-50",
                  )}
                >
                  {serviceDrop &&
                    serviceDrop.categoryId === (category?.id ?? null) &&
                    serviceDrop.beforeId === s.id &&
                    s.id !== drag?.id &&
                    bar}
                  <div className="flex items-stretch">
                    {grip("service", s.id, s.name || t("catalogue.newService"))}
                    <button
                      type="button"
                      onClick={() => setOpen({ type: "service", id: s.id })}
                      aria-label={t("catalogue.editService", {
                        name: s.name || t("menu.newService"),
                      })}
                      className={cn(
                        "flex min-h-[46px] min-w-0 flex-1 items-center gap-2.5 py-2 pr-4 text-left transition-colors hover:bg-tea-green-900",
                        readOnly && "pl-4",
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            "block truncate text-sm font-medium",
                            !s.name && "text-muted-foreground",
                          )}
                        >
                          {s.name || t("catalogue.newService")}
                        </span>
                        {s.description && (
                          <span className="block truncate text-xs text-muted-foreground">
                            {s.description}
                          </span>
                        )}
                      </span>
                      <span className="w-16 shrink-0 text-right text-[13px] text-muted-foreground tabular-nums">
                        {serviceLength(s.durationMinutes)}
                      </span>
                      <span
                        className={cn(
                          "w-16 shrink-0 text-right text-sm font-semibold tabular-nums",
                          s.priceMinor === null && "text-[13px] text-primary",
                        )}
                      >
                        {s.priceMinor === null
                          ? t("svc.setPrice")
                          : formatMoneyShort(s.priceMinor)}
                      </span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
            {serviceDrop &&
              serviceDrop.categoryId === (category?.id ?? null) &&
              serviceDrop.beforeId === null && (
                <div className="py-1">{bar}</div>
              )}
            {!readOnly && (
              <button
                type="button"
                onClick={() => addService(category?.id ?? null)}
                className="flex h-11 w-full items-center gap-1 border-t border-tea-green-900 px-4 text-[13px] font-semibold text-tea-green-200 hover:underline"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                {category?.name
                  ? t("catalogue.addServiceIn", { name: category.name })
                  : t("catalogue.addService")}
              </button>
            )}
          </section>
        </div>
      ))}
      {categoryDrop && categoryDrop.beforeId === null && !loose.length && bar}

      {clashes.length > 0 && (
        <p
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-semibold text-red-800"
        >
          {t("catalogue.clash", { names: clashes.join("; ") })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {t("catalogue.help")}
        {!readOnly && value.services.length + value.categories.length > 1 && (
          <> {t("catalogue.dragHint")}</>
        )}
      </p>

      <Dialog open={openService !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent
          className={cn(
            "gap-0 scroll-pb-36 p-0 sm:max-w-[28rem]",
            PHONE_SHEET,
            DRAWER,
          )}
        >
          {openService && (
            <ServiceFields
              service={openService}
              catalogue={value}
              rebook={rebook}
              deposits={deposits}
              readOnly={readOnly}
              onChange={setService}
              onDelete={() => deleteService(openService)}
              onClose={close}
              t={t}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={openCategory !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent
          className={cn("gap-0 p-0 sm:max-w-[26rem]", PHONE_SHEET)}
        >
          {openCategory && (
            <CategoryFields
              category={openCategory}
              count={
                value.services.filter((s) => s.categoryId === openCategory.id)
                  .length
              }
              readOnly={readOnly}
              onChange={setCategory}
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
export function MoneyBox({
  minor,
  onChange,
  label: aria,
}: {
  minor: number | null;
  onChange: (minor: number | null) => void;
  label: string;
}) {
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
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-muted-foreground">
        £
      </span>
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

function MinutesBox({
  minutes,
  onChange,
  label: aria,
}: {
  minutes: number;
  onChange: (m: number) => void;
  label: string;
}) {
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

/** Done, and Delete under it; or, for a team member, that only the owner can change this. */
function DrawerFoot({
  readOnly,
  onClose,
  onDelete,
  deleteLabel,
  t,
}: {
  readOnly: boolean;
  onClose: () => void;
  onDelete: () => void;
  deleteLabel: string;
  t: T;
}) {
  return (
    <div className="sticky -bottom-5 z-10 -mx-[18px] -mb-5 mt-auto flex flex-col gap-1 bg-popover px-[18px] pb-5 pt-2 md:-mx-6 md:px-6">
      {readOnly ? (
        <p className="text-center text-xs text-muted-foreground">
          {t("settings.ownerOnly")}
        </p>
      ) : (
        <>
          <button
            type="button"
            onClick={onClose}
            className="h-[52px] rounded-[14px] bg-primary text-base font-semibold text-primary-foreground md:h-11 md:text-[0.95rem]"
          >
            {t("svc.done")}
          </button>
          <p className="text-center text-xs text-muted-foreground">
            {t("menu.saveAfter")}
          </p>
          <button
            type="button"
            onClick={onDelete}
            className="flex h-11 items-center justify-center gap-1.5 text-sm font-semibold text-red-700"
          >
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
  deposits,
  readOnly,
  onChange,
  onDelete,
  onClose,
  t,
}: {
  service: CatalogueService;
  catalogue: Catalogue;
  rebook: boolean;
  deposits: boolean;
  readOnly: boolean;
  onChange: (next: CatalogueService) => void;
  onDelete: () => void;
  onClose: () => void;
  t: T;
}) {
  const set = (patch: Partial<CatalogueService>) =>
    onChange({ ...s, ...patch });
  const category = catalogue.categories.find((c) => c.id === s.categoryId);
  const others = catalogue.services.filter(
    (o) => o.id !== s.id && o.name.trim(),
  );
  const weeks = s.rebookWeeks ?? 0;
  const name = s.name || t("catalogue.newService");

  return (
    // min-w-0: inside the dialog's grid, so a long name truncates rather than widening the sheet.
    <fieldset
      disabled={readOnly}
      className="flex min-h-full min-w-0 flex-col gap-5 px-[18px] pb-5 pt-3 md:px-6 md:pt-5"
    >
      <div
        className="mx-auto h-1.5 w-10 rounded-full bg-tea-green-700 md:hidden"
        aria-hidden="true"
      />
      <div className="flex min-w-0 items-center gap-2.5 pr-12">
        <span
          className="h-3.5 w-3.5 shrink-0 rounded-[4px]"
          style={{ background: colourOf(category) }}
          aria-hidden="true"
        />
        <DialogTitle className="min-w-0 truncate font-heading text-xl font-semibold">
          {name}
        </DialogTitle>
      </div>

      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("svc.name")}</span>
        <input
          data-service-name
          autoFocus={!s.name}
          value={s.name}
          maxLength={NAME_MAX}
          onChange={(e) => set({ name: e.target.value })}
          placeholder={t("catalogue.namePlaceholder")}
          className={box}
        />
      </label>

      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("catalogue.category")}</span>
        <select
          value={s.categoryId ?? ""}
          onChange={(e) => set({ categoryId: e.target.value || null })}
          className={box}
        >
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
          <MinutesBox
            minutes={s.durationMinutes}
            onChange={(durationMinutes) => set({ durationMinutes })}
            label={`${name}: ${t("menu.colLength")}`}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={label}>{t("svc.priceFrom")}</span>
          <MoneyBox
            minor={s.priceMinor}
            onChange={(priceMinor) => set({ priceMinor })}
            label={`${name}: ${t("svc.price")}`}
          />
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

      {deposits && (
        <div className="flex flex-col gap-1.5">
          <label className="flex flex-col gap-1.5">
            <span className={label}>{t("dep.serviceLabel")}</span>
            <select
              value={s.depositRule ?? "salon"}
              onChange={(e) => set({ depositRule: serviceDepositRule(e.target.value) })}
              className={box}
            >
              {SERVICE_DEPOSIT_RULES.map((r) => (
                <option key={r} value={r}>
                  {t(`dep.service.${r}`)}
                </option>
              ))}
            </select>
          </label>
          {s.depositRule === "fixed" && (
            <MoneyBox
              minor={s.depositFixedMinor ?? null}
              onChange={(depositFixedMinor) => set({ depositFixedMinor })}
              label={`${name}: ${t("dep.serviceLabel")}`}
            />
          )}
        </div>
      )}

      {rebook && (
        <div className="flex flex-col gap-2 rounded-[14px] bg-tea-green-900 px-3.5 py-3">
          <span className={label}>{t("menu.rebookTitle")}</span>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[13.5px]">
            <span className="inline-flex items-center rounded-[11px] border-[1.5px] border-tea-green-600 bg-card">
              <button
                type="button"
                onClick={() =>
                  set({
                    rebookWeeks: weeks > 1 ? weeks - 1 : null,
                    ...(weeks > 1 ? {} : { rebookServiceId: null }),
                  })
                }
                disabled={!weeks}
                aria-label={t("svc.fewerWeeks")}
                className="h-9 w-9 text-lg disabled:opacity-35"
              >
                −
              </button>
              <span className="min-w-14 text-center font-bold tabular-nums">
                {weeks ? t("svc.weeksN", { n: weeks }) : t("svc.off")}
              </span>
              <button
                type="button"
                onClick={() =>
                  set({ rebookWeeks: Math.min(REBOOK_WEEKS_MAX, weeks + 1) })
                }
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
                onChange={(e) =>
                  set({ rebookServiceId: e.target.value || null })
                }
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
          <span className="text-xs text-muted-foreground">
            {t("svc.rebookHelp")}
          </span>
        </div>
      )}

      <DrawerFoot
        readOnly={readOnly}
        onClose={onClose}
        onDelete={onDelete}
        deleteLabel={t("catalogue.deleteService")}
        t={t}
      />
    </fieldset>
  );
}

function CategoryFields({
  category: c,
  count,
  readOnly,
  onChange,
  onDelete,
  onClose,
  t,
}: {
  category: CatalogueCategory;
  count: number;
  readOnly: boolean;
  onChange: (next: CatalogueCategory) => void;
  onDelete: () => void;
  onClose: () => void;
  t: T;
}) {
  return (
    <fieldset
      disabled={readOnly}
      className="flex min-w-0 flex-col gap-4 px-[18px] pb-5 pt-3 md:px-6 md:pt-5"
    >
      <div
        className="mx-auto h-1.5 w-10 rounded-full bg-tea-green-700 md:hidden"
        aria-hidden="true"
      />
      <DialogTitle className="truncate pr-12 font-heading text-xl font-semibold">
        {c.name || t("catalogue.newCategory")}
      </DialogTitle>
      <label className="flex flex-col gap-1.5">
        <span className={label}>{t("catalogue.categoryName")}</span>
        <input
          autoFocus={!c.name}
          value={c.name}
          maxLength={NAME_MAX}
          onChange={(e) => onChange({ ...c, name: e.target.value })}
          placeholder={t("price.exampleGroup")}
          className={box}
        />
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
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">
            {t("svc.colourPick")}
          </span>
          <span className="font-mono text-xs text-muted-foreground">
            {colourOf(c)}
          </span>
        </label>
      </div>
      {count > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("catalogue.deleteCategoryHint", { n: count })}
        </p>
      )}
      <DrawerFoot
        readOnly={readOnly}
        onClose={onClose}
        onDelete={onDelete}
        deleteLabel={t("catalogue.deleteCategory")}
        t={t}
      />
    </fieldset>
  );
}
