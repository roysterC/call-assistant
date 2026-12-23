/**
 * Whether this server can take deposits at all: Kikai's Stripe key is set,
 * and Stripe's notices about salons' accounts reach it. Until both are,
 * Settings has no Deposits tab, so nothing half-works for a salon.
 */
export function depositsAvailable(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY && process.env.STRIPE_CONNECT_WEBHOOK_SECRET);
}
