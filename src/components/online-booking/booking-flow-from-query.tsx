"use client";

import { useSearchParams } from "next/navigation";
import { BookingFlow } from "./booking-flow";

type Props = Omit<
  React.ComponentProps<typeof BookingFlow>,
  "initialService" | "initialTreatment" | "initialStylist" | "initialStart"
>;

/**
 * The booking flow, opened where the link asked: ?service=, ?category=
 * (or ?treatment=, as links made before categories say it), ?stylist=,
 * ?start= (see the booking page).
 *
 * Read here in the browser rather than by the page, so the page itself is
 * the same for every visitor and can be cached (src/app/(salon)). In a
 * cached page this part is drawn in the browser: put it inside <Suspense>,
 * with the plain flow as the fallback the cached HTML carries.
 */
export function BookingFlowFromQuery(props: Props) {
  const q = useSearchParams();
  return (
    <BookingFlow
      {...props}
      initialService={q.get("service")}
      initialTreatment={q.get("category") ?? q.get("treatment")}
      initialStylist={q.get("stylist")}
      initialStart={q.get("start")}
    />
  );
}
