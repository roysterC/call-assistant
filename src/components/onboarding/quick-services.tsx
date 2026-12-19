"use client";

/**
 * The price list as rows, for setting up: a name, how long, a price, and
 * the next row. No drawer per service; Enter goes on (name, then length,
 * then price, then the next row or a new one). Groups, finishes and extras
 * are left for Settings: a typed row goes in "Services" (or the only group
 * shown). Two rows with one name are marked, as only one could be booked.
 */

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { minorToInput, parseMoney } from "@/lib/money";
import { nextGroupColour } from "@/lib/colour";
import { plainClashes, uniqueId, type MenuKind, type SalonMenu } from "@/lib/price-menu";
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
  menu,
  onChange,
  update,
  startTyping = false,
}: {
  menu: SalonMenu;
  onChange: (next: SalonMenu) => void;
  /** A change made to the list as it is when it runs: Undo puts a row back into whatever the list is by then. */
  update: (change: (now: SalonMenu) => SalonMenu) => void;
  /** Opened by "Type them in": a first row, ready to type in. */
  startTyping?: boolean;
}) {
  const { t } = useT();
  const { notify } = useDialogs();
  // Where focus goes once the next render has the row: "name-<g>-<k>" or "price-<g>-<k>".
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });

  const setKind = (g: number, k: number, patch: Partial<MenuKind>) =>
    onChange({
      ...menu,
      treatments: menu.treatments.map((tr, i) => (i === g ? { ...tr, kinds: tr.kinds.map((x, j) => (j === k ? { ...x, ...patch } : x)) } : tr)),
    });

  /**
   * A row on the end: in the last group shown that has no finishes (a
   * service typed into one with finishes would be booked as each of them,
   * unseen here), else in a new group, "Services".
   */
  function addRow() {
    // The "Services" group, or the only group shown; with several (from lists or a
    // photo), a service typed in is not filed under one of them by chance.
    const open = menu.treatments.map((tr, i) => [tr, i] as const).filter(([tr]) => tr.kinds.length > 0 && tr.finishes.length === 0);
    const plain = open.find(([tr]) => tr.name.trim().toLowerCase() === t("menu.defaultGroup").toLowerCase());
    const g = plain ? plain[1] : open.length === 1 && menu.treatments.filter((tr) => tr.kinds.length > 0).length === 1 ? open[0][1] : -1;
    if (g >= 0) {
      const tr = menu.treatments[g];
      focusNext.current = `name-${g}-${tr.kinds.length}`;
      onChange({
        ...menu,
        treatments: menu.treatments.map((x, i) =>
          i === g ? { ...x, kinds: [...x.kinds, { name: "", durationMinutes: 45, priceMinor: null }] } : x
        ),
      });
      return;
    }
    focusNext.current = `name-${menu.treatments.length}-0`;
    onChange({
      ...menu,
      treatments: [
        ...menu.treatments,
        {
          id: uniqueId("treatment", menu.treatments.map((x) => x.id)),
          name: t("menu.defaultGroup"),
          colour: nextGroupColour(menu.treatments.map((x) => x.colour)),
          kinds: [{ name: "", durationMinutes: 45, priceMinor: null }],
          finishes: [],
          extras: [],
        },
      ],
    });
  }

  /** Gone, with a moment to put it back; focus on to the row after, or Add. */
  function removeRow(g: number, k: number) {
    const tr = menu.treatments[g];
    const gone = tr.kinds[k];
    const kinds = tr.kinds.filter((_, j) => j !== k);
    // A group left with nothing in it stays (empty groups are not shown), so Undo has it to go back into.
    onChange({ ...menu, treatments: menu.treatments.map((x, i) => (i === g ? { ...x, kinds } : x)) });
    focusNext.current = kinds[k] ? `name-${g}-${k}` : "add-service";
    if (!gone.name.trim()) return;
    notify(t("onbs.removed", { name: gone.name }), "success", {
      label: t("menu.undo"),
      onClick: () =>
        update((now) => {
          const at = now.treatments.findIndex((x) => x.id === tr.id);
          if (at < 0 || now.treatments[at].kinds.some((x) => x.name.trim().toLowerCase() === gone.name.trim().toLowerCase())) return now;
          const back = [...now.treatments[at].kinds];
          const put = Math.min(k, back.length);
          back.splice(put, 0, gone);
          // Back on the row it put back, not lost with the toast.
          focusNext.current = `name-${at}-${put}`;
          return { ...now, treatments: now.treatments.map((x, i) => (i === at ? { ...x, kinds: back } : x)) };
        }),
    });
  }

  // "Type them in" with nothing yet: one row to start, focused.
  const started = useRef(false);
  useEffect(() => {
    if (startTyping && !started.current && menu.treatments.every((tr) => tr.kinds.length === 0)) {
      started.current = true;
      addRow();
    }
  });

  const groups = menu.treatments.filter((tr) => tr.kinds.length > 0).length;
  // Rows numbered down the whole list, for their labels; the last row shown, for Enter.
  const numbers = new Map<string, number>();
  let count = 0;
  menu.treatments.forEach((tr, g) => tr.kinds.forEach((_, k) => numbers.set(`${g}-${k}`, ++count)));
  const lastShown = [...numbers.keys()].at(-1);
  // Two services with one name: only one could be booked, the other lost on saving.
  // Only what this list shows and can fix: a clash among finishes or extras is Settings' to sort.
  const clashes = plainClashes(menu);
  const clashKey = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
  const clashing = new Set(clashes.map(clashKey));
  // A tap on a length (a picker): on to the price after choosing. Arrow keys
  // step through lengths and stay.
  const picked = useRef(false);
  // The next row shown after this one, across groups.
  const after = (g: number, k: number) => {
    const keys = [...numbers.keys()];
    return keys[keys.indexOf(`${g}-${k}`) + 1]?.split("-").map(Number) as [number, number] | undefined;
  };

  return (
    <div className="space-y-3">
      {menu.treatments.map((tr, g) =>
        tr.kinds.length === 0 ? null : (
          <section key={tr.id} aria-label={tr.name}>
            {/* The group's name, only once there is more than one (from a photo or a list). */}
            {groups > 1 && <h3 className="mb-1.5 text-[13px] font-semibold text-muted-foreground">{tr.name}</h3>}
            <ul className="space-y-3">
              {tr.kinds.map((k, i) => {
                const name = k.name || t("onbs.newService");
                const isLast = lastShown === `${g}-${i}`;
                return (
                  // A phone: the name across, then length, price and remove under it,
                  // so a long name is read whole. Wider: one row.
                  <li key={i} className="grid grid-cols-[7rem_minmax(0,1fr)_2.75rem] items-center gap-1.5 border-b border-border pb-3 last:border-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_2.75rem] sm:border-0 sm:pb-0">
                    <input
                      id={`name-${g}-${i}`}
                      value={k.name}
                      placeholder={t("onbs.newService")}
                      maxLength={80}
                      aria-label={t("onbs.nameOf", { n: numbers.get(`${g}-${i}`) ?? i + 1 })}
                      enterKeyHint="next"
                      autoCapitalize="sentences"
                      onChange={(e) => setKind(g, i, { name: e.target.value })}
                      aria-invalid={clashing.has(clashKey(k.name)) || undefined}
                      aria-describedby={clashing.has(clashKey(k.name)) ? "name-clash" : undefined}
                      onKeyDown={(e) => {
                        // Name, then how long, then the price: the length is asked, not left at 45.
                        if (e.key === "Enter") {
                          e.preventDefault();
                          document.getElementById(`length-${g}-${i}`)?.focus();
                        }
                      }}
                      className={cn(box, "col-span-3 placeholder:text-muted-foreground sm:col-span-1", clashing.has(clashKey(k.name)) && "border-red-300 focus-visible:border-red-400")}
                    />
                    <span className="relative block">
                      <select
                        id={`length-${g}-${i}`}
                        value={k.durationMinutes}
                        aria-label={`${name}: ${t("onbs.length")}`}
                        onPointerDown={() => (picked.current = true)}
                        onChange={(e) => {
                          setKind(g, i, { durationMinutes: Number(e.target.value) });
                          if (picked.current) document.getElementById(`price-${g}-${i}`)?.focus();
                          picked.current = false;
                        }}
                        // A tap that picked nothing: the next arrow key stays put.
                        onBlur={() => (picked.current = false)}
                        onKeyDown={(e) => {
                          picked.current = false;
                          if (e.key === "Enter") {
                            e.preventDefault();
                            document.getElementById(`price-${g}-${i}`)?.focus();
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
                      id={`price-${g}-${i}`}
                      minor={k.priceMinor}
                      label={`${name}: ${t("onbs.price")}`}
                      placeholder={t("onbs.price")}
                      badLabel={t("onbs.badPrice")}
                      onChange={(priceMinor) => setKind(g, i, { priceMinor })}
                      onEnter={() => {
                        const next = after(g, i);
                        if (isLast || !next) return addRow();
                        // On to the next service: its price when it has a name (a list
                        // being priced), else its name.
                        const [ng, nk] = next;
                        const named = Boolean(menu.treatments[ng]?.kinds[nk]?.name.trim());
                        document.getElementById(`${named ? "price" : "name"}-${ng}-${nk}`)?.focus();
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => removeRow(g, i)}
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
        )
      )}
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
