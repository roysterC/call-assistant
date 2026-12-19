"use client";

import { cn } from "@/lib/utils";

/**
 * A filter, period or view chip: the one pill every screen uses (DESIGN.md,
 * filter chips). Ink when chosen, a sage hairline otherwise; 44px tall on a
 * phone; the focus ring. `radio`: one of a set (To ring / Done, Day / Week),
 * read out as "1 of 2" (the group gives the arrow keys); otherwise a toggle,
 * with aria-pressed.
 */
export function FilterChip({
  on,
  onClick,
  radio,
  children,
  className,
  ...rest
}: {
  on: boolean;
  onClick: () => void;
  radio?: boolean;
  children: React.ReactNode;
  className?: string;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "children" | "className">) {
  return (
    <button
      type="button"
      onClick={onClick}
      role={radio ? "radio" : undefined}
      aria-checked={radio ? on : undefined}
      aria-pressed={radio ? undefined : on}
      tabIndex={radio && !on ? -1 : undefined}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:h-11 phone:px-4",
        on ? "border-foreground bg-foreground text-background" : "border-tea-green-700 bg-card hover:bg-tea-green-900",
        className
      )}
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * Arrow keys (and Home / End) for a set of radio chips: move the choice and
 * focus. Put on the element with role="radiogroup"; each chip carries
 * data-value.
 */
export function radioKeys<T extends string>(values: readonly T[], current: T, choose: (v: T) => void) {
  return (e: React.KeyboardEvent<HTMLElement>) => {
    const i = values.indexOf(current);
    const to =
      e.key === "ArrowRight" || e.key === "ArrowDown"
        ? (i + 1) % values.length
        : e.key === "ArrowLeft" || e.key === "ArrowUp"
          ? (i - 1 + values.length) % values.length
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? values.length - 1
              : null;
    if (to === null) return;
    e.preventDefault();
    choose(values[to]);
    e.currentTarget.querySelector<HTMLElement>(`[data-value="${values[to]}"]`)?.focus();
  };
}
