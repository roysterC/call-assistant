/** What the receptionist knows of the salon's deposits, for a client who asks. */

import { liveDeposits } from "./ask";
import type { DepositSettings } from "./rules";

const WHO: Record<DepositSettings["depositWho"], string> = {
  everyone: "clients",
  new: "new clients",
  past_no_show: "clients who have missed a visit before",
};

/** The salon's own answers, with its deposit rules after them where it asks for deposits. */
export async function faqWithDeposits(organizationId: string, faq: string | null): Promise<string | null> {
  const live = await liveDeposits(organizationId).catch(() => null);
  if (!live) return faq;
  return [faq?.trim(), depositFacts(live.settings)].filter(Boolean).join("\n\n");
}

export function depositFacts(s: DepositSettings): string {
  const which = s.depositAppliesTo === "all" ? "" : " for some services";
  const late = s.depositLateAction === "credit" ? "put towards their next visit" : "not refunded";
  if (s.depositType === "card") {
    return (
      `Do you take a deposit? No, but the salon asks ${WHO[s.depositWho]}${which} to save a card when they book, on a link. Nothing is taken then. ` +
      `Cancelled ${s.depositRefundHours} hours or more before, it is free; later than that, or if they do not come, the salon can charge the card. ` +
      "prepare_booking says whether a booking needs one and how much could be charged: never guess an amount, and never take card details."
    );
  }
  return (
    `Do you take a deposit? The salon asks ${WHO[s.depositWho]} for one${which} when they book, paid by card from a link. ` +
    `It comes off the bill. Cancelled ${s.depositRefundHours} hours or more before, it is refunded; later than that, or if they do not come, it is ${late}. ` +
    "prepare_booking says whether a booking needs one and how much: never guess an amount, and never take card details."
  );
}
