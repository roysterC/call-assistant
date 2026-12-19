/**
 * Whether "Continue with Google" is offered: only once its keys are set
 * (README, "Sign in with Google"). Read on the server; the pages ask
 * /api/auth/providers, which lists Google only when it is on.
 */
export function googleEnabled(): boolean {
  return Boolean(process.env.AUTH_GOOGLE_ID?.trim() && process.env.AUTH_GOOGLE_SECRET?.trim());
}
