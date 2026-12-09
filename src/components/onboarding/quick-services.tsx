"use client";

/**
 * The price list as rows, for setting up: a name, how long, a price, and
 * the next row. No drawer per service; Enter goes on (name, then price, then
 * a new row) and the keyboard stays up. Groups, finishes and extras are left
 * for Settings: a new row goes in the last group, or one called "Services".
 */

import { useEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { useT } from "@/components/providers/language-provider";
import { serviceLength } from "@/components/settings/price-list-editor";
import { minorToInput, parseMoney } from "@/lib/money";
import { nextGroupColour } from "@/lib/colour";
import { uniqueId, type MenuKind, type SalonMenu } from "@/lib/price-menu";
import { cn } from "@/lib/utils";

/** The lengths offered; a service already longer or odd keeps its own. */
const LENGTHS = [10, 15, 20, 30, 45, 60, 75, 90, 105, 120, 150, 180, 240];

const box =
  "h-11 w-full rounded-xl border-[1.5px] border-input bg-card px-3 text-base focus-visible:border-ring focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

/** A price kept as it is typed ("12." stays), and following a change from outside. */
function Price({ minor, onChange, label, id, onEnter }: { minor: number | null; onChange: (m: number | null) => void; label: string; id: string; onEnter: () => void }) {
  const [text, setText] = useState(minorToInput(minor));
  const [seen, setSeen] = useState(minor);
  if (minor !== seen) {
    setSeen(minor);
    if (parseMoney(text) !== minor) setText(minorToInput(minor));
  }
  return (
    <span className="relative block">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground">£</span>
      <input
        id={id}
        inputMode="decimal"
        enterKeyHint="next"
        value={text}
        placeholder="—"
        aria-label={label}
        onChange={(e) => {
          setText(e.target.value);
          onChange(parseMoney(e.target.value));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter();
          }
        }}
        className={cn(box, "pl-7 tabular-nums placeholder:text-muted-foreground")}
      />
    </span>
  );
}

export function QuickServices({
  menu,
  onChange,
  startTyping = false,
}: {
  menu: SalonMenu;
  onChange: (next: SalonMenu) => void;
  /** Opened by "Type them in": a first row, ready to type in. */
  startTyping?: boolean;
}) {
  const { t } = useT();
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

  /** A row on the end: in the last group, or the first group, "Services". */
  function addRow() {
    const last = menu.treatments.at(-1);
    if (last) {
      const g = menu.treatments.length - 1;
      focusNext.current = `name-${g}-${last.kinds.length}`;
      onChange({
        ...menu,
        treatments: menu.treatments.map((tr, i) =>
          i === g ? { ...tr, kinds: [...tr.kinds, { name: "", durationMinutes: tr.kinds.at(-1)?.durationMinutes ?? 45, priceMinor: null }] } : tr
        ),
      });
      return;
    }
    focusNext.current = "name-0-0";
    onChange({
      ...menu,
      treatments: [
        {
          id: uniqueId("treatment", []),
          name: t("menu.defaultGroup"),
          colour: nextGroupColour([]),
          kinds: [{ name: "", durationMinutes: 45, priceMinor: null }],
          finishes: [],
          extras: [],
        },
      ],
    });
  }

  function removeRow(g: number, k: number) {
    const tr = menu.treatments[g];
    const kinds = tr.kinds.filter((_, j) => j !== k);
    onChange({
      ...menu,
      // A group left with nothing in it goes too (unless it has finishes, set in Settings).
      treatments: kinds.length || tr.finishes.length ? menu.treatments.map((x, i) => (i === g ? { ...x, kinds } : x)) : menu.treatments.filter((_, i) => i !== g),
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

  return (
    <div className="space-y-3">
      {menu.treatments.map((tr, g) =>
        tr.kinds.length === 0 ? null : (
          <section key={tr.id} aria-label={tr.name}>
            {/* The group's name, only once there is more than one (from a photo or a list). */}
            {groups > 1 && <h3 className="mb-1.5 text-[13px] font-semibold text-muted-foreground">{tr.name}</h3>}
            <ul className="space-y-3">
              {tr.kinds.map((k, i) => {
                const name = k.name || t("menu.newService");
                const isLast = g === menu.treatments.length - 1 && i === tr.kinds.length - 1;
                return (
                  // A phone: the name across, then length, price and remove under it,
                  // so a long name is read whole. Wider: one row.
                  <li key={i} className="grid grid-cols-[minmax(0,1fr)_6rem_2.75rem] items-center gap-1.5 border-b border-border pb-3 last:border-0 last:pb-0 sm:grid-cols-[minmax(0,1fr)_6rem_5.5rem_2.75rem] sm:border-0 sm:pb-0">
                    <input
                      id={`name-${g}-${i}`}
                      value={k.name}
                      placeholder={t("menu.newService")}
                      aria-label={t("onbs.nameOf", { n: i + 1 })}
                      enterKeyHint="next"
                      autoCapitalize="sentences"
                      onChange={(e) => setKind(g, i, { name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          document.getElementById(`price-${g}-${i}`)?.focus();
                        }
                      }}
                      className={cn(box, "col-span-3 placeholder:text-muted-foreground sm:col-span-1")}
                    />
                    <select
                      value={k.durationMinutes}
                      aria-label={`${name}: ${t("menu.colLength")}`}
                      onChange={(e) => setKind(g, i, { durationMinutes: Number(e.target.value) })}
                      className={cn(box, "appearance-none px-2 text-center text-[15px] tabular-nums")}
                    >
                      {[...new Set([...LENGTHS, k.durationMinutes])].sort((a, b) => a - b).map((m) => (
                        <option key={m} value={m}>{serviceLength(m)}</option>
                      ))}
                    </select>
                    <Price
                      id={`price-${g}-${i}`}
                      minor={k.priceMinor}
                      label={`${name}: ${t("menu.colPrice")}`}
                      onChange={(priceMinor) => setKind(g, i, { priceMinor })}
                      onEnter={() => {
                        if (isLast) return addRow();
                        // On to the next service: its price when it has a name (a list
                        // being priced), else its name.
                        const [ng, nk] = i + 1 < tr.kinds.length ? [g, i + 1] : [g + 1, 0];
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
      <button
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
