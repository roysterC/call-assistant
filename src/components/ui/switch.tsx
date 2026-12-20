"use client";

import { useId } from "react";
import { cn } from "@/lib/utils";

/**
 * An on/off setting: its name and what it does, with the app's switch beside
 * them (a 44px tap on a phone). For the settings that matter most (taking
 * bookings online, rebooking texts), where a small checkbox undersold them.
 */
export function SwitchRow({
  checked,
  onChange,
  label,
  hint,
  className,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label: React.ReactNode;
  hint?: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={cn("flex items-start gap-3", className)}>
      <div className="min-w-0 flex-1">
        <p id={`${id}-label`} className="font-medium">
          {label}
        </p>
        {hint && (
          <p id={`${id}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )}
      </div>
      <Switch
        checked={checked}
        onChange={onChange}
        labelledBy={`${id}-label`}
        describedBy={hint ? `${id}-hint` : undefined}
      />
    </div>
  );
}

/**
 * The switch alone, for a card's header or a row that has its own label: named
 * by `label`, or by the element `labelledBy` points at.
 */
export function Switch({
  checked,
  onChange,
  label,
  labelledBy,
  describedBy,
  disabled,
}: {
  checked: boolean;
  onChange: (on: boolean) => void;
  label?: string;
  labelledBy?: string;
  describedBy?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group flex shrink-0 items-center rounded-full focus-visible:outline-none phone:h-11 phone:w-[54px] phone:justify-center"
    >
      <span
        aria-hidden="true"
        className={cn(
          "relative h-7 w-12 rounded-full ring-1 ring-inset transition-colors group-focus-visible:ring-3 group-focus-visible:ring-ring/50 group-disabled:opacity-60",
          checked ? "bg-primary ring-primary" : "bg-muted ring-muted-foreground"
        )}
      >
        <span className={cn("absolute top-[3px] left-[3px] h-[22px] w-[22px] rounded-full shadow-sm transition-[transform,background-color]", checked ? "translate-x-5 bg-white" : "bg-muted-foreground")} />
      </span>
    </button>
  );
}
