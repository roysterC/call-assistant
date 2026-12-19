import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireTenant, isErrorResponse } from "@/lib/tenant";
import { emailAvailable } from "@/lib/email";
import { createInvitation, emailInvitation, INVITATION_FIELDS } from "@/lib/invitations";
import { linkOrigin } from "@/lib/app-origin";
import { rateLimit } from "@/lib/rate-limit";
import { refuseIfRestricted } from "@/lib/plan-access";
import { teamAccess } from "@/lib/team-access";

/**
 * The salon's logins, for its owner. Each team member's sign-in (`access`,
 * by their id) is shown on the team itself (Settings → Team,
 * src/lib/team-access.ts); `users` and `invitations` are every login and
 * open staff invitation, for the few that belong to nobody on the team
 * (made before logins went with the team). An owner invites staff only;
 * making another owner stays with Kikai (Admin).
 */

export async function GET(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  const [users, invitations, access] = await Promise.all([
    prisma.user.findMany({
      where: { organizationId: ctx.organizationId, role: { in: ["admin", "member"] } },
      select: { id: true, name: true, email: true, role: true, technician: { select: { archivedAt: true } } },
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
    }),
    prisma.invitation.findMany({
      where: { organizationId: ctx.organizationId, role: "member", acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { ...INVITATION_FIELDS, technicianId: true },
      orderBy: { createdAt: "desc" },
    }),
    teamAccess(ctx.organizationId),
  ]);
  return NextResponse.json({
    users: users.map(({ technician, ...u }) => ({ ...u, isYou: u.id === ctx.userId, onTeam: Boolean(technician && !technician.archivedAt) })),
    invitations,
    access,
    canEmail: emailAvailable(),
  });
}

/**
 * { email, language?, delivery? }: invite a member of staff who is on
 * nobody's team entry. Kept for the API; the page invites through the team. "email" (the
 * default where email is set up) sends the link and never returns it. "link"
 * (the only way while email isn't set up) returns it, once, for the owner to
 * send; a login made from it doesn't count as a confirmed email.
 */
export async function POST(req: NextRequest) {
  const ctx = await requireTenant(req);
  if (isErrorResponse(ctx)) return ctx;
  // Nothing new while the plan is paused (src/lib/plan.ts).
  const paused = await refuseIfRestricted(ctx.organizationId, ctx);
  if (paused) return paused;
  const { allowed } = rateLimit("team-invite", ctx.organizationId, { tokens: 20, refillPerSecond: 1 / 180 });
  if (!allowed) return NextResponse.json({ error: "Too many invitations at once. Try again later.", code: "tooMany" }, { status: 429 });
  const body = await req.json().catch(() => ({}));
  const origin = linkOrigin(req.nextUrl.origin);
  const base = {
    organizationId: ctx.organizationId,
    email: body?.email,
    role: "member",
    createdById: ctx.userId === "dev-user" ? null : ctx.userId,
    language: body?.language,
  };
  if (body?.delivery !== "link" && emailAvailable()) {
    const sent = await emailInvitation({ ...base, origin });
    if (!sent.ok) return NextResponse.json({ error: sent.error, code: sent.code }, { status: sent.status });
    return NextResponse.json({ invitation: sent.invitation });
  }
  const made = await createInvitation({ ...base, delivery: "link" });
  if (!made.ok) return NextResponse.json({ error: made.error, code: made.code }, { status: made.status });
  return NextResponse.json({ invitation: made.invitation, link: `${origin}/invite/${made.token}` });
}
