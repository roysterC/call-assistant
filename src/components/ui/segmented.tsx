"use client";

import { radioKeys } from "@/components/ui/filter-chip";
import { cn } from "@/lib/utils";

/**
 * Two or three choices side by side, one of them on: Owner or Staff, the
 * salon's hours or their own. A radio group (arrow keys move the choice),
 * drawn as a tray with the choice raised in it. 44px tall on a phone.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled = false,
  className,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
  /** What the choice is, for a screen reader. */
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  const values = options.map((o) => o.value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      onKeyDown={disabled ? undefined : radioKeys(values, value, onChange)}
      className={cn("inline-flex self-start rounded-xl bg-tea-green-900 p-[3px]", className)}
    >
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-value={o.value}
            tabIndex={on ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(o.value)}
            className={cn(
              "h-11 rounded-[10px] px-3.5 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed md:h-9",
              on ? "bg-card text-foreground shadow-surface" : "text-muted-foreground hover:text-foreground disabled:hover:text-muted-foreground"
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
