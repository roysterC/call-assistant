/**
 * Small pieces shared by the salon's page (salon-site.tsx) and its client
 * parts (salon-reviews.tsx, enquire-form.tsx): the stars of a rating, the
 * salon's initials for when it has no profile picture, and when a review
 * was left, in words.
 */

const STAR = "M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z";

export function Star({ on, size, color = "currentColor" }: { on: boolean; size: number; color?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path d={STAR} fill={on ? color : "none"} stroke={color} strokeWidth={1.6} strokeLinejoin="round" />
    </svg>
  );
}

/** Five stars, `rating` of them filled (rounded to the nearest), read out as "4.9 out of 5 stars". */
export function Stars({ rating, size, color, label = true }: { rating: number; size: number; color?: string; label?: boolean }) {
  const filled = Math.round(rating);
  return (
    <span
      className="inline-flex gap-0.5"
      {...(label ? { role: "img", "aria-label": `${rating} out of 5 stars` } : { "aria-hidden": true })}
    >
      {[1, 2, 3, 4, 5].map((i) => (
        <Star key={i} on={i <= filled} size={size} color={color} />
      ))}
    </span>
  );
}

/** "DOAI Systems" → "DS"; "Lux" → "LU". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter((w) => /\p{L}|\d/u.test(w));
  const letter = (w: string) => [...w].find((c) => /\p{L}|\d/u.test(c)) ?? "";
  if (words.length >= 2) return (letter(words[0]) + letter(words[1])).toUpperCase();
  const only = [...(words[0] ?? "")].filter((c) => /\p{L}|\d/u.test(c));
  return only.slice(0, 2).join("").toUpperCase();
}

/** "today", "3 days ago", "2 weeks ago", "4 months ago", "1 year ago". */
export function agoText(iso: string, now: Date = new Date()): string {
  const days = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000));
  const n = (k: number, unit: string) => `${k} ${unit}${k === 1 ? "" : "s"} ago`;
  if (days < 1) return "today";
  if (days < 2) return "yesterday";
  if (days < 7) return n(days, "day");
  if (days < 31) return n(Math.floor(days / 7), "week");
  if (days < 365) return n(Math.floor(days / 30), "month");
  return n(Math.floor(days / 365), "year");
}
