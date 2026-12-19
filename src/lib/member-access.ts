/**
 * A team member's sign-in, as Settings → Team shows it (src/lib/team-access.ts
 * works it out). On its own so the page can use it without the database.
 */
export type MemberAccess =
  | { state: "signedIn"; email: string; owner: boolean }
  | { state: "invited"; email: string; sentAt: string; expiresAt: string; delivery: string }
  | { state: "expired"; email: string }
  | { state: "none" };
