"use client";

/**
 * The price list as rows, for setting up: a name, how long, a price, and
 * the next row. No drawer per service; Enter goes on (name, then length,
 * then price, then the next row or a new one). Categories, descriptions and
 * the rest are left for Settings: a typed row goes in the only category
 * used, else in none. Two rows with one name are marked, as only one could
 * be booked.
 */

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { minorToInput, parseMoney } from "@/lib/money";
import { clashingNames, nameKey, type Catalogue, type CatalogueService } from "@/lib/catalogue";
import { blankService } from "@/components/settings/services-editor";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { cn } from "@/lib/utils";

/** The lengths offered; a service already longer or odd keeps its own. */
const LENGTHS = [10, 15, 20, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240];

/** "45 min", "1 h 15", in the reader's language. */
export function lengthText(min: number, t: ReturnType<typeof useT>["t"]): string {
  if (min < 60) return t("onbs.min", { n: min });
  const h = Math.floor(min / 60);
  return min % 60 ? t("onbs.hm", { h, m: min % 60 }) : t("onbs.h", { h });
}

const box =
  "h-11 w-full rounded-xl border-[1.5px] border-input bg-card px-3 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** A price kept as it is typed ("12." stays), and following a change from outside. */
function Price({
  minor,
  onChange,
  label,
  id,
  onEnter,
  placeholder,
  badLabel,
}: {
  minor: number | null;
  onChange: (m: number | null) => void;
  label: string;
  id: string;
  onEnter: () => void;
  placeholder: string;
  /** Said with the box when what is in it is not a price. */
  badLabel: string;
}) {
  const [text, setText] = useState(minorToInput(minor));
  const [seen, setSeen] = useState(minor);
  if (minor !== seen) {
    setSeen(minor);
    if (parseMoney(text) !== minor) setText(minorToInput(minor));
  }
  // Typed but not a price ("abc"): marked, not quietly kept as no price.
  const bad = text.trim() !== "" && parseMoney(text) === null;
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">£</span>
      <input
        id={id}
        inputMode="decimal"
        enterKeyHint="next"
        value={text}
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? `${id}-bad` : undefined}
        onChange={(e) => {
          // The £ is shown already: one typed is left out, not doubled.
          const v = e.target.value.replace(/£/g, "");
          setText(v);
          onChange(parseMoney(v));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          }
        }}
        className={cn(box, "pl-7 tabular-nums placeholder:text-muted-foreground", bad && "border-red-300")}
      />
      {bad && (
        <span id={`${id}-bad`} className="sr-only">
          {badLabel}
        </span>
      )}
    </span>
  );
}

export function QuickServices({
  catalogue,
  onChange,
  update,
  startTyping = false,
}: {
  catalogue: Catalogue;
  onChange: (next: Catalogue) => void;
  /** A change made to the list as it is when it runs: Undo puts a row back into whatever the list is by then. */
  update: (change: (now: Catalogue) => Catalogue) => void;
  /** Opened by "Type them in": a first row, ready to type in. */
  startTyping?: boolean;
}) {
  const { t } = useT();
  const { notify } = useDialogs();
  // Where focus goes once the next render has the row: "name-<n>" or "price-<n>", n its place shown.
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  // The rows as shown: by category, in order, then those in none.
  const known = new Set(catalogue.categories.map((c) => c.id));
  const sections = [
    ...catalogue.categories.map((c) => ({ id: c.id, name: c.name, services: catalogue.services.filter((s) => s.categoryId === c.id) })),
    { id: "", name: "", services: catalogue.services.filter((s) => !s.categoryId || !known.has(s.categoryId)) },
  ].filter((x) => x.services.length > 0);
  const rows = sections.flatMap((x) => x.services);
  const place = new Map(rows.map((s, i) => [s.id, i]));

  const setService = (id: string, patch: Partial<CatalogueService>) =>
    onChange({ ...catalogue, services: catalogue.services.map((s) => (s.id === id ? { ...s, ...patch } : s)) });

  /** A row on the end: in the only category used, else in none. */
  function addRow() {
    const used = sections.filter((x) => x.id);
    const categoryId = used.length === 1 && sections.length === 1 ? used[0].id : null;
    const s = { ...blankService(catalogue, categoryId), durationMinutes: 45 };
    // Shown at the end of its section: the last section, which is where it goes.
    focusNext.current = `name-${rows.length}`;
    onChange({ ...catalogue, services: [...catalogue.services, s] });
  }

  /** Gone, with a moment to put it back; focus on to the row after, or Add. */
  function removeRow(gone: CatalogueService) {
    const at = catalogue.services.findIndex((s) => s.id === gone.id);
    const shownAt = place.get(gone.id) ?? 0;
    onChange({ ...catalogue, services: catalogue.services.filter((s) => s.id !== gone.id) });
    focusNext.current = rows[shownAt + 1] ? `name-${shownAt}` : "add-service";
    if (!gone.name.trim()) return;
    notify(t("onbs.removed", { name: gone.name }), "success", {
      label: t("menu.undo"),
      onClick: () =>
        update((now) => {
          if (now.services.some((s) => s.id === gone.id || nameKey(s.name) === nameKey(gone.name))) return now;
          const services = [...now.services];
          services.splice(Math.min(at, services.length), 0, gone);
          return { ...now, services };
        }),
    });
  }

  // "Type them in" with nothing yet: one row to start, focused.
  const started = useRef(false);
  useEffect(() => {
    if (startTyping && !started.current && catalogue.services.length === 0) {
      started.current = true;
      addRow();
    }
  });

  // Two services with one name: only one could be booked.
  const clashes = clashingNames({ categories: [], services: catalogue.services });
  const clashing = new Set(clashes.map(nameKey));
  // A tap on a length (a picker): on to the price after choosing. Arrow keys
  // step through lengths and stay.
  const picked = useRef(false);

  return (
    <div className="space-y-3">
      {sections.map((sec) => (
        <section key={sec.id || "none"} aria-label={sec.name || undefined}>
          {/* The category's name, only once there is more than one section (from a photo). */}
          {sections.length > 1 && <h3 className="mb-1.5 text-[13px] font-semibold text-muted-foreground">{sec.name || t("catalogue.noCategory")}</h3>}
          <ul className="space-y-3">
            {sec.services.map((k) => {
              const n = place.get(k.id)!;
              const name = k.name || t("onbs.newService");
              const isLast = n === rows.length - 1;
              const clash = Boolean(k.name.trim()) && clashing.has(nameKey(k.name));
              return (
                // A phone: the name across, then length, price and remove under it,
                // so a long name is read whole. Wider: one row.
                <li key={k.id} className="grid grid-cols-[7rem_minmax(0,1fr)_2.75rem] items-center gap-1.5 border-b border-border pb-3 last:border-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_2.75rem] sm:border-0 sm:pb-0">
                  <input
                    id={`name-${n}`}
                    value={k.name}
                    placeholder={t("onbs.newService")}
                    maxLength={80}
                    aria-label={t("onbs.nameOf", { n: n + 1 })}
                    enterKeyHint="next"
                    autoCapitalize="sentences"
                    onChange={(e) => setService(k.id, { name: e.target.value })}
                    aria-invalid={clash || undefined}
                    aria-describedby={clash ? "name-clash" : undefined}
                    onKeyDown={(e) => {
                      // Name, then how long, then the price: the length is asked, not left at 45.
                      if (e.key === "Enter") {
                        e.preventDefault();
                        document.getElementById(`length-${n}`)?.focus();
                      }
                    }}
                    className={cn(box, "col-span-3 placeholder:text-muted-foreground sm:col-span-1", clash && "border-red-300 focus-visible:border-red-400")}
                  />
                  <span className="relative block">
                    <select
                      id={`length-${n}`}
                      value={k.durationMinutes}
                      aria-label={`${name}: ${t("onbs.length")}`}
                      onPointerDown={() => (picked.current = true)}
                      onChange={(e) => {
                        setService(k.id, { durationMinutes: Number(e.target.value) });
                        if (picked.current) document.getElementById(`price-${n}`)?.focus();
                        picked.current = false;
                      }}
                      // A tap that picked nothing: the next arrow key stays put.
                      onBlur={() => (picked.current = false)}
                      onKeyDown={(e) => {
                        picked.current = false;
                        if (e.key === "Enter") {
                          e.preventDefault();
                          document.getElementById(`price-${n}`)?.focus();
                        }
                      }}
                      className={cn(box, "appearance-none pl-3 pr-8 tabular-nums")}
                    >
                      {[...new Set([...LENGTHS, k.durationMinutes])].sort((a, b) => a - b).map((m) => (
                        <option key={m} value={m}>{lengthText(m, t)}</option>
                      ))}
                    </select>
                    <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                  </span>
                  <Price
                    id={`price-${n}`}
                    minor={k.priceMinor}
                    label={`${name}: ${t("onbs.price")}`}
                    placeholder={t("onbs.price")}
                    badLabel={t("onbs.badPrice")}
                    onChange={(priceMinor) => setService(k.id, { priceMinor })}
                    onEnter={() => {
                      const next = rows[n + 1];
                      if (isLast || !next) return addRow();
                      // On to the next service: its price when it has a name (a list
                      // being priced), else its name.
                      document.getElementById(`${next.name.trim() ? "price" : "name"}-${n + 1}`)?.focus();
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => removeRow(k)}
                    aria-label={t("onbs.remove", { name })}
                    className="flex h-11 w-11 items-center justify-center rounded-xl text-muted-foreground hover:bg-tea-green-900 hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      {clashes.length > 0 && (
        <p id="name-clash" role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-800">
          {t("menu.clash", { names: clashes.join("; ") })}
        </p>
      )}
      <button
        id="add-service"
        type="button"
        onClick={addRow}
        className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-input text-sm font-semibold text-foreground hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Plus className="h-4 w-4" aria-hidden />
        {t("menu.addService")}
      </button>
    </div>
  );
}
