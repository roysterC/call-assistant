import { cn } from "@/lib/utils";

/**
 * A grey block where content is about to be: the shape of what is coming,
 * not a spinner, so the page does not jump when it arrives. Sage Wash one step down
 * (tea-green-800), so it shows on the page and on a card. Hidden from
 * screen readers; put the blocks inside a `Loading` so they hear one
 * "Loading…" instead. Still, not pulsing, for anyone who asked for less motion.
 */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <div aria-hidden="true" style={style} className={cn("animate-pulse rounded-lg bg-tea-green-800 motion-reduce:animate-none", className)} />;
}

/** The status around a set of skeletons: read out once, as `label`. */
export function Loading({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" className={className}>
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** List rows: a round avatar and two lines, as in Clients, Callbacks and Conversations. */
export function SkeletonRows({ count = 5, avatar = true, className }: { count?: number; avatar?: boolean; className?: string }) {
  return (
    <div className={cn("flex flex-col", className)}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex items-center gap-3 px-3 py-3">
          {avatar && <Skeleton className="h-10 w-10 shrink-0 rounded-full" />}
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            {/* Varied widths, so it reads as names and lines rather than bars. */}
            <Skeleton className="h-3.5 rounded-md" style={{ width: `${[55, 40, 62, 48, 35, 58][i % 6]}%` }} />
            <Skeleton className="h-3 rounded-md" style={{ width: `${[80, 70, 75, 85, 65, 72][i % 6]}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Chips under a page title. */
export function SkeletonChips({ count = 3, className }: { count?: number; className?: string }) {
  return (
    <div className={cn("flex gap-1.5", className)}>
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-8 rounded-full phone:h-11" style={{ width: `${[72, 60, 84, 66][i % 4]}px` }} />
      ))}
    </div>
  );
}

/** A page title at the display size. */
export function SkeletonTitle({ className }: { className?: string }) {
  return <Skeleton className={cn("h-8 w-44 rounded-xl", className)} />;
}
