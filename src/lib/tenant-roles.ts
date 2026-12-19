/**
 * The roles a login may have. Kept apart from tenant.ts so sign-in (auth.ts,
 * which tenant.ts imports) can check them too.
 *
 * Stylist logins were withdrawn: a "stylist" row left in the database is not
 * a role, so it can neither sign in nor reach any route.
 */
export type TenantRole = "member" | "admin" | "superAdmin";

export const TENANT_ROLES: readonly TenantRole[] = ["member", "admin", "superAdmin"];

export function isTenantRole(role: unknown): role is TenantRole {
  return TENANT_ROLES.includes(role as TenantRole);
}

/**
 * Someone who signed up and has not yet typed in the code we emailed
 * (src/lib/signup.ts): an owner's login with no salon and no confirmed email.
 * They may sign in, but only to reach the code screen; the salon is made when
 * they confirm. A login left by a deleted salon whose address was never
 * confirmed looks the same, and is treated the same: confirming makes it a
 * new salon, as signing up again with that address would.
 */
export function isPendingSignup(user: { organizationId: string | null; role: string | null; emailVerified: Date | null }): boolean {
  return user.organizationId === null && user.role === "admin" && user.emailVerified === null;
}

/** On a route's refusal of a pending signup: the page goes to the code screen (api-fetch.ts). */
export const CONFIRM_EMAIL_HEADER = "x-kikai-confirm-email";
