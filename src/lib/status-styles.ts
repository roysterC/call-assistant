/**
 * How statuses look, in one place: bookings, texts and patch tests.
 *
 * These colours carry meaning, so they cannot come from the generic Badge
 * variants — those describe emphasis (default / secondary / outline), not
 * whether something went well. Mapping meaning onto emphasis is how a table
 * once rendered "new" and "resolved" with the same variant: the two states
 * most needing to be told apart looked identical.
 */

interface StatusStyle {
  label: string;
  className: string;
}

/**
 * One badge shape for all of the below.
 *
 * Kept next to the palettes because the tables that use them were
 * otherwise each repeating the same `inline-flex items-center rounded-md
 * border px-1.5 …` string, which is how two of them ended up a pixel apart.
 */
export const STATUS_BADGE =
  "inline-flex items-center rounded-md border px-1.5 py-0.5 text-[10px] font-medium whitespace-nowrap";

/**
 * Every entry is the same shape, from the Sage palette (globals.css): a pale
 * fill, the darkest step of the same scale for text, a mid step for the
 * border. Tea green is done or good, cornsilk new or waiting, papaya whip
 * needs attention, red (kept from Tailwind; the palette has none) a problem.
 * Each is written out in full rather than assembled from a hue.
 * Tailwind scans source for literal class names, so `bg-${hue}-500/15` would
 * compile to nothing and the badges would render bare.
 */
export const APPOINTMENT_STATUS: Record<string, StatusStyle> = {
  booked: {
    label: "Booked",
    className: "bg-cornsilk-600 text-cornsilk-100 border-cornsilk-400",
  },
  completed: {
    label: "Completed",
    className: "bg-tea-green-800 text-tea-green-100 border-tea-green-600",
  },
  cancelled: {
    label: "Cancelled",
    className: "bg-muted text-muted-foreground border-border",
  },
  no_show: {
    label: "No show",
    className: "bg-red-50 text-red-700 border-red-200",
  },
};

export function appointmentStatus(status: string): StatusStyle {
  return (
    APPOINTMENT_STATUS[status] ?? {
      label: status.replace(/_/g, " "),
      className: "bg-muted text-muted-foreground border-border",
    }
  );
}

/**
 * Papaya whip (amber), and never truncated in the table.
 *
 * A patch test is a 48-hour lead time and a skin-reaction liability. Buried in
 * a notes column it gets missed, and the consequence lands on the client — so
 * it gets its own colour, distinct from every status above.
 */
export const PATCH_TEST_BADGE =
  "bg-papaya-whip-700 text-papaya-whip-100 border-papaya-whip-400";

/** Whether the confirmation text actually went out. */
export const SMS_STATUS: Record<"sent" | "failed" | "pending", StatusStyle> = {
  sent: {
    label: "Sent",
    className: "bg-tea-green-800 text-tea-green-100 border-tea-green-600",
  },
  failed: {
    label: "Failed",
    className: "bg-red-50 text-red-700 border-red-200",
  },
  pending: {
    label: "Not sent",
    className: "bg-muted text-muted-foreground border-border",
  },
};
