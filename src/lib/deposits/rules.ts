/**
 * Deposits, the rules: what a salon asks for ahead of a visit, of whom, and
 * what happens to it if the client cancels. Plain functions, no database or
 * Stripe, so the settings page, the booking page and the server all read
 * them the same way. Taking the money is ./payments.ts.
 *
 * The salon chooses all of it in Settings › Deposits, and nothing is ever
 * asked for until it has switched deposits on and its Stripe account can
 * take payments (depositsLive).
 */

import { formatMoneyShort } from "@/lib/money";

export const DEPOSIT_MODES = ["percent", "fixed"] as const;
/** Money when they book, or a card saved and charged only if they let the salon down. */
export const DEPOSIT_TYPES = ["deposit", "card"] as const;
export const DEPOSIT_APPLIES = ["all", "chosen", "over_price"] as const;
export const DEPOSIT_WHO = ["everyone", "new", "past_no_show"] as const;
export const DEPOSIT_LATE = ["keep", "credit"] as const;
/** Stripe's payment page stays open for 30 minutes at the least and a day at the most. */
export const PAY_WITHIN_CHOICES = [30, 60, 1440] as const;
export const REFUND_HOURS_CHOICES = [24, 48, 72] as const;
/** What a service says about its own deposit (Service.depositRule). */
export const SERVICE_DEPOSIT_RULES = ["salon", "always", "fixed", "none"] as const;

export type DepositType = (typeof DEPOSIT_TYPES)[number];
export type DepositMode = (typeof DEPOSIT_MODES)[number];
export type DepositApplies = (typeof DEPOSIT_APPLIES)[number];
export type DepositWho = (typeof DEPOSIT_WHO)[number];
export type DepositLate = (typeof DEPOSIT_LATE)[number];
export type ServiceDepositRule = (typeof SERVICE_DEPOSIT_RULES)[number];

/** The least Stripe will charge a card in pounds. */
export const DEPOSIT_MIN_MINOR = 30;
/** A typing slip's ceiling: £500. */
export const DEPOSIT_MAX_MINOR = 50_000;
export const POLICY_TEXT_MAX = 300;
/** Kikai's share is capped at 20%, in hundredths of a percent. */
export const COMMISSION_MAX_BPS = 2000;

export interface DepositSettings {
  depositsEnabled: boolean;
  depositType: DepositType;
  depositMode: DepositMode;
  depositPercent: number;
  depositFixedMinor: number;
  depositAppliesTo: DepositApplies;
  depositOverPriceMinor: number | null;
  depositWho: DepositWho;
  depositPayWithinMinutes: number;
  depositRefundHours: number;
  depositLateAction: DepositLate;
  depositPolicyText: string | null;
}

export const DEPOSIT_DEFAULTS: DepositSettings = {
  depositsEnabled: false,
  depositType: "deposit",
  depositMode: "percent",
  depositPercent: 25,
  depositFixedMinor: 500,
  depositAppliesTo: "chosen",
  depositOverPriceMinor: null,
  depositWho: "new",
  depositPayWithinMinutes: 60,
  depositRefundHours: 48,
  depositLateAction: "keep",
  depositPolicyText: null,
};

/** The columns, for a Prisma select. */
export const DEPOSIT_SELECT = Object.fromEntries(Object.keys(DEPOSIT_DEFAULTS).map((k) => [k, true])) as {
  [K in keyof DepositSettings]: true;
};

const oneOf = <T>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or);

function whole(v: unknown, min: number, max: number): number | null {
  if (v === null || v === undefined || v === "" || typeof v === "boolean") return null;
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/** A deposit amount in pence, brought to the least or most one can be; null for none. */
export function depositAmount(v: unknown): number | null {
  const n = whole(v, 1, Number.MAX_SAFE_INTEGER);
  return n === null ? null : Math.min(Math.max(n, DEPOSIT_MIN_MINOR), DEPOSIT_MAX_MINOR);
}

/** The settings, read from the database or a request: anything not understood is its default. */
export function parseDepositSettings(raw: unknown): DepositSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEPOSIT_DEFAULTS;
  const text = typeof r.depositPolicyText === "string" ? r.depositPolicyText.trim().slice(0, POLICY_TEXT_MAX) : "";
  return {
    depositsEnabled: r.depositsEnabled === true,
    depositType: oneOf(r.depositType, DEPOSIT_TYPES, d.depositType),
    depositMode: oneOf(r.depositMode, DEPOSIT_MODES, d.depositMode),
    depositPercent: whole(r.depositPercent, 1, 100) ?? d.depositPercent,
    depositFixedMinor: depositAmount(r.depositFixedMinor) ?? d.depositFixedMinor,
    depositAppliesTo: oneOf(r.depositAppliesTo, DEPOSIT_APPLIES, d.depositAppliesTo),
    depositOverPriceMinor: whole(r.depositOverPriceMinor, 0, 1_000_000),
    depositWho: oneOf(r.depositWho, DEPOSIT_WHO, d.depositWho),
    depositPayWithinMinutes: oneOf(Number(r.depositPayWithinMinutes), PAY_WITHIN_CHOICES as readonly number[], d.depositPayWithinMinutes),
    depositRefundHours: oneOf(Number(r.depositRefundHours), REFUND_HOURS_CHOICES as readonly number[], d.depositRefundHours),
    depositLateAction: oneOf(r.depositLateAction, DEPOSIT_LATE, d.depositLateAction),
    depositPolicyText: text || null,
  };
}

/** Where the salon's own Stripe account stands (Organization.stripeConnectStatus). */
export type ConnectStatus = "pending" | "active" | "restricted";

/** Whether the salon asks for deposits now: switched on, and able to take one. */
export function depositsLive(s: Pick<DepositSettings, "depositsEnabled">, connect: { accountId: string | null; status: string | null }): boolean {
  return s.depositsEnabled && connect.accountId !== null && connect.status === "active";
}

/** What the amount depends on, of a service booked. */
export interface DepositService {
  priceMinor: number | null;
  /** Missing: follows the salon's rule. */
  depositRule?: string;
  depositFixedMinor?: number | null;
}

export function serviceDepositRule(v: unknown): ServiceDepositRule {
  return oneOf(v, SERVICE_DEPOSIT_RULES, "salon");
}

/**
 * What a visit's deposit comes to, in pence; 0 for none.
 *
 * Each service that asks for one adds its part: its own amount, or the
 * salon's percentage of its price. The salon's flat amount is asked once a
 * visit, however many treatments are in it, and stands in where a service
 * has no price to take a percentage of. A price quoted in a chat is the
 * price of the whole visit. Never more than the visit costs, and nothing at
 * all when it comes to less than a card can be charged.
 */
export function depositFor(s: DepositSettings, services: DepositService[], quotedPriceMinor: number | null = null): number {
  const prices = services.map((x) => x.priceMinor);
  const known = prices.every((p): p is number => p !== null);
  const total = quotedPriceMinor ?? (known ? sum(prices) : null);

  const asks = services.filter((x) => {
    const rule = serviceDepositRule(x.depositRule);
    if (rule === "none") return false;
    if (rule === "always" || (rule === "fixed" && depositAmount(x.depositFixedMinor) !== null)) return true;
    if (s.depositAppliesTo === "all") return true;
    return s.depositAppliesTo === "over_price" && total !== null && s.depositOverPriceMinor !== null && total >= s.depositOverPriceMinor;
  });
  if (asks.length === 0) return 0;

  let amount = 0;
  let flat = false;
  const byPercent: DepositService[] = [];
  for (const x of asks) {
    const own = serviceDepositRule(x.depositRule) === "fixed" ? depositAmount(x.depositFixedMinor) : null;
    if (own !== null) amount += own;
    else if (s.depositMode === "fixed") flat = true;
    else byPercent.push(x);
  }
  if (byPercent.length > 0) {
    // Quoted: the whole visit's price, less what the services not in the percentage cost.
    const base =
      quotedPriceMinor !== null
        ? Math.max(0, quotedPriceMinor - sum(services.filter((x) => !byPercent.includes(x)).map((x) => x.priceMinor ?? 0)))
        : sum(byPercent.map((x) => x.priceMinor ?? 0));
    amount += Math.round((base * s.depositPercent) / 100);
    if (quotedPriceMinor === null && byPercent.some((x) => x.priceMinor === null)) flat = true;
  }
  if (flat) amount += s.depositFixedMinor;
  if (total !== null) amount = Math.min(amount, total);
  return amount >= DEPOSIT_MIN_MINOR ? Math.min(amount, DEPOSIT_MAX_MINOR) : 0;
}

const sum = (list: number[]) => list.reduce((n, x) => n + x, 0);

/** Kikai's share of a deposit. Stripe wants it less than the charge; 0 is not sent at all. */
export function commissionOn(amountMinor: number, bps: number): number {
  const share = Math.min(Math.max(0, Math.round(bps) || 0), COMMISSION_MAX_BPS);
  return Math.floor((amountMinor * share) / 10_000);
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A visit sooner than this is not asked for a deposit: there is no time to pay it. */
export const DEPOSIT_MIN_NOTICE_MS = 30 * MINUTE;

/**
 * When an unpaid booking is let go: the salon's time to pay, but an hour
 * before the visit at the latest, so the time can still go to someone else.
 * Always half an hour at least. Null when the visit is too soon to ask.
 */
export function payBy(startsAt: Date, payWithinMinutes: number, now: Date): Date | null {
  const left = startsAt.getTime() - now.getTime();
  if (left < DEPOSIT_MIN_NOTICE_MS) return null;
  const latest = Math.max(now.getTime() + DEPOSIT_MIN_NOTICE_MS, startsAt.getTime() - HOUR);
  return new Date(Math.min(now.getTime() + payWithinMinutes * MINUTE, latest));
}

/** Whether a client cancelling at `now` is too late to have the deposit back. */
export function isLate(startsAt: Date, refundHours: number, now: Date): boolean {
  return startsAt.getTime() - now.getTime() < refundHours * HOUR;
}

/** The terms a client agrees to by paying: copied onto the Payment. */
export interface DepositTerms {
  kind: DepositType;
  refundHours: number;
  lateAction: DepositLate;
  policyText: string | null;
}

/**
 * The terms in plain words, as shown before anything is paid (the booking
 * page, the payment page, Stripe's page). A visit already inside the
 * cancelling time says so, rather than promising a refund it cannot have.
 */
export function policyLines(t: DepositTerms, startsAt: Date, now: Date, amountMinor: number): string[] {
  if (t.kind === "card") {
    const fee = formatMoneyShort(amountMinor);
    return [
      "Nothing is taken now. Your card is saved by Stripe, and the salon never sees its number.",
      isLate(startsAt, t.refundHours, now)
        ? `Your visit is less than ${t.refundHours} hours away, so if you cancel or don't come, the salon can charge your card ${fee}.`
        : `Cancel ${t.refundHours} hours or more before and you pay nothing. Later than that, or if you don't come, the salon can charge your card ${fee}. ` +
          "Moving your visit later than that doesn't change this.",
      "If the salon cancels, you pay nothing.",
      "Your card is removed within a week of your visit.",
    ];
  }
  const after = t.lateAction === "credit" ? "kept as credit towards your next visit" : "not refunded";
  return [
    "It comes off your bill on the day.",
    isLate(startsAt, t.refundHours, now)
      ? `Your visit is less than ${t.refundHours} hours away, so if you cancel or don't come, the deposit is ${after}.`
      : `Cancel ${t.refundHours} hours or more before and you get it back. Later than that, or if you don't come, it's ${after}. ` +
        "Move your visit later than that and the deposit moves with it, but can't be refunded.",
    "If the salon cancels, you get it back in full.",
  ];
}

/** Stripe's own page shows at most 1200 characters under its button. */
export function policyParagraph(t: DepositTerms, startsAt: Date, now: Date, amountMinor: number): string {
  return [...policyLines(t, startsAt, now, amountMinor), t.policyText].filter(Boolean).join(" ").slice(0, 1200);
}

/** The same terms in a breath, for the receptionist to say before a booking is made. */
export function spokenTerms(amountMinor: number, t: DepositTerms, startsAt: Date, now: Date, by: "text" | "chat"): string {
  if (t.kind === "card") {
    const fee = formatMoneyShort(amountMinor);
    return (
      `To hold it they save a card on a link ${by === "text" ? "we text them" : "sent here"}, and nothing is taken now. ` +
      (isLate(startsAt, t.refundHours, now)
        ? `As it is less than ${t.refundHours} hours away, if they cancel or do not come the salon can charge it ${fee}.`
        : `Cancel ${t.refundHours} hours or more before and it is free; later than that, or if they do not come, the salon can charge it ${fee}.`)
    );
  }
  const after = t.lateAction === "credit" ? "goes towards their next visit" : "is not refunded";
  return (
    `To hold it there is a ${formatMoneyShort(amountMinor)} deposit, paid by card from a link ${by === "text" ? "we text them" : "sent here"}, and it comes off the bill. ` +
    (isLate(startsAt, t.refundHours, now)
      ? `As it is less than ${t.refundHours} hours away, if they cancel or do not come it ${after}.`
      : `Cancel ${t.refundHours} hours or more before and it is refunded; later than that, or if they do not come, it ${after}.`)
  );
}

/** What is asked for, in the receptionist's words: a deposit to pay, or a card to save. */
export function askWords(kind: string, amountMinor: number) {
  const amount = `${formatMoneyShort(amountMinor)} deposit`;
  return kind === "card"
    ? { until: "their card is saved", link: "the link to save their card", pending: "their card has not been saved", doing: "saving", done: "saved" }
    : { until: `the ${amount} is paid`, link: `the link to pay the ${amount}`, pending: `the ${amount} has not been paid`, doing: "paying", done: "paid" };
}

/** "£10 deposit". */
export function depositLabel(amountMinor: number): string {
  return `${formatMoneyShort(amountMinor)} deposit`;
}
