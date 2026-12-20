/**
 * Everyone on a salon's team signs in as themselves. Adding someone to the
 * team (Settings → Team) takes their email, and saving the team emails them
 * an invitation (src/lib/invitations.ts) that names them: the link asks only
 * for a password, and the login it makes is theirs (Technician.userId). There
 * is no separate list of logins to keep in step with the team.
 *
 * Taking someone off the team ends their access: their open invitation is
 * withdrawn, and a member of staff's login is removed. (An owner's is not:
 * the owner may well not do nails.)
 *
 * Team members from before this, with no email, are left as they are: their
 * drawer offers to add one.
 */

import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { loadTeam, syncTeam } from "@/lib/technicians";
import { emailAvailable } from "@/lib/email";
import { createInvitation, emailInvitation, normaliseEmail } from "@/lib/invitations";
import { inviteStatus } from "@/lib/invite-status";
import type { Stylist } from "@/lib/salon-config";
import type { MemberAccess } from "@/lib/member-access";

export type { MemberAccess } from "@/lib/member-access";

type Db = Pick<typeof prisma, "technician" | "invitation" | "user">;

/** Why a team list cannot be saved, for the page to say (and point at the person). */
export type TeamEmailProblem = { code: "teamEmail" | "teamEmailBad" | "teamEmailTwice"; name: string };

/**
 * Every new team member needs an email (their invitation goes to it); any
 * email given must look like one; and two people cannot share one. Someone
 * already on the team without one (from before) is left alone, as is a
 * new entry that is a login already (onboarding's owner).
 */
export function teamEmailProblem(team: readonly Stylist[]): TeamEmailProblem | null {
  const seen = new Map<string, string>();
  for (const s of team) {
    const typed = s.email?.trim() ?? "";
    if (!typed) {
      if (!s.id && !s.userId) return { code: "teamEmail", name: s.name.trim() };
      continue;
    }
    const email = normaliseEmail(typed);
    if (!email) return { code: "teamEmailBad", name: s.name.trim() };
    if (seen.has(email)) return { code: "teamEmailTwice", name: s.name.trim() };
    seen.set(email, s.name);
  }
  return null;
}

/** What happened to an invitation the save sent: "sent", or why not. */
export type InviteOutcome = { id: string; name: string; email: string; outcome: "sent" | "taken" | "send" | "noEmail" };

/**
 * After the team is saved: an invitation for each person with an email, no
 * login, and no open invitation to that email. So a new person is invited,
 * and a changed address gets a new link; nobody is emailed twice for the
 * same save.
 */
export async function inviteTeam(input: {
  organizationId: string;
  team: readonly Stylist[];
  origin: string;
  createdById: string | null;
  language?: unknown;
  db?: Db;
  now?: Date;
}): Promise<InviteOutcome[]> {
  const db = input.db ?? prisma;
  const now = input.now ?? new Date();
  const ids = input.team.flatMap((s) => (s.id ? [s.id] : []));
  if (!ids.length) return [];
  const rows = await db.technician.findMany({
    where: { id: { in: ids }, organizationId: input.organizationId, archivedAt: null, userId: null, email: { not: null } },
    select: {
      id: true,
      name: true,
      email: true,
      inviteAsOwner: true,
      invitations: {
        where: { acceptedAt: null, revokedAt: null },
        select: { email: true, acceptedAt: true, revokedAt: true, expiresAt: true },
      },
    },
  });
  const out: InviteOutcome[] = [];
  for (const r of rows) {
    const email = normaliseEmail(r.email);
    if (!email) continue;
    // Already asked, at this address, and the link still works.
    if (r.invitations.some((i) => i.email === email && inviteStatus(i, now) === "pending")) continue;
    const base = {
      organizationId: input.organizationId,
      email,
      role: r.inviteAsOwner ? "admin" : "member",
      createdById: input.createdById,
      language: input.language,
      technicianId: r.id,
    };
    if (!emailAvailable()) {
      // No email from this server: the drawer's "Copy link" is the way.
      out.push({ id: r.id, name: r.name, email, outcome: "noEmail" });
      continue;
    }
    const sent = await emailInvitation({ ...base, origin: input.origin });
    out.push({
      id: r.id,
      name: r.name,
      email,
      outcome: sent.ok ? "sent" : sent.code === "taken" ? "taken" : "send",
    });
  }
  return out;
}

/** A link for one team member, to pass on (by text or WhatsApp), or emailed again. */
export async function inviteMember(input: {
  organizationId: string;
  technicianId: string;
  delivery: "email" | "link";
  origin: string;
  createdById: string | null;
  language?: unknown;
}): Promise<{ ok: true; link?: string } | { ok: false; status: number; error: string; code: string }> {
  const t = await prisma.technician.findFirst({
    where: { id: input.technicianId, organizationId: input.organizationId, archivedAt: null },
    select: { id: true, email: true, userId: true, inviteAsOwner: true },
  });
  if (!t) return { ok: false, status: 404, error: "Not found", code: "notFound" };
  if (t.userId) return { ok: false, status: 409, error: "They already sign in.", code: "signedIn" };
  const email = normaliseEmail(t.email);
  if (!email) return { ok: false, status: 400, error: "Add their email first.", code: "email" };
  const base = {
    organizationId: input.organizationId,
    email,
    role: t.inviteAsOwner ? "admin" : "member",
    createdById: input.createdById,
    language: input.language,
    technicianId: t.id,
  };
  if (input.delivery === "email" && emailAvailable()) {
    const sent = await emailInvitation({ ...base, origin: input.origin });
    return sent.ok ? { ok: true } : { ok: false, status: sent.status, error: sent.error, code: sent.code };
  }
  const made = await createInvitation({ ...base, delivery: "link" });
  if (!made.ok) return { ok: false, status: made.status, error: made.error, code: made.code };
  return { ok: true, link: `${input.origin}/invite/${made.token}` };
}

/**
 * Those taken off the team: their open invitations withdrawn, and a member
 * of staff's login removed (it was theirs alone). Whether anyone's login
 * went, so the bill can be looked at again.
 */
export async function endAccess(db: Db, organizationId: string, technicianIds: readonly string[], now: Date = new Date()): Promise<number> {
  if (!technicianIds.length) return 0;
  await db.invitation.updateMany({
    where: { organizationId, technicianId: { in: [...technicianIds] }, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const linked = await db.technician.findMany({
    where: { organizationId, id: { in: [...technicianIds] }, userId: { not: null } },
    select: { userId: true },
  });
  const userIds = linked.flatMap((t) => (t.userId ? [t.userId] : []));
  if (!userIds.length) return 0;
  const gone = await db.user.deleteMany({ where: { id: { in: userIds }, organizationId, role: "member" } });
  return gone.count;
}

/** Each team member's sign-in, by their id. */
export async function teamAccess(organizationId: string, now: Date = new Date()): Promise<Record<string, MemberAccess>> {
  const rows = await prisma.technician.findMany({
    where: { organizationId, archivedAt: null },
    select: {
      id: true,
      user: { select: { email: true, role: true } },
      invitations: {
        where: { acceptedAt: null, revokedAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { email: true, createdAt: true, expiresAt: true, acceptedAt: true, revokedAt: true, delivery: true },
      },
    },
  });
  const out: Record<string, MemberAccess> = {};
  for (const r of rows) {
    const inv = r.invitations[0];
    out[r.id] = r.user
      ? { state: "signedIn", email: r.user.email, owner: r.user.role !== "member" }
      : inv && inviteStatus(inv, now) === "pending"
        ? { state: "invited", email: inv.email, sentAt: inv.createdAt.toISOString(), expiresAt: inv.expiresAt.toISOString(), delivery: inv.delivery }
        : inv
          ? { state: "expired", email: inv.email }
          : { state: "none" };
  }
  return out;
}

/**
 * Finishing onboarding: the owner goes on the team, signing in as
 * themselves, doing everything on every open day (changed in Settings like
 * anyone's). Someone already on it under their name becomes them; an owner
 * already on it is left as they are. The team list's copy in the settings
 * is written with it. Whether anything changed.
 */
export async function putOwnerOnTeam(organizationId: string, userId: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    if (await tx.technician.findFirst({ where: { organizationId, userId, archivedAt: null }, select: { id: true } })) return false;
    const owner = await tx.user.findUnique({ where: { id: userId }, select: { name: true, email: true } });
    if (!owner) return false;
    const name = owner.name?.trim() || owner.email.split("@")[0];
    const team = (await loadTeam(tx, organizationId)) ?? [];
    const same = team.findIndex((s) => !s.userId && s.name.trim().toLowerCase() === name.toLowerCase());
    const next: Stylist[] =
      same >= 0
        ? team.map((s, i) => (i === same ? { ...s, userId } : s))
        : [{ name, email: owner.email, userId, workingDays: [], services: [] }, ...team];
    const { team: saved } = await syncTeam(tx, organizationId, next);
    await tx.organizationSettings.update({
      where: { organizationId },
      data: { teamMembers: saved as unknown as Prisma.InputJsonValue },
    });
    return true;
  });
}

/**
 * Owner or Staff, for each person on the team (Stylist.access): a login's own
 * role once they sign in, else what their invitation makes them. An entry
 * that doesn't say is left as it is; Kikai's own logins (superAdmin) never
 * change here.
 *
 * Nobody may be left an owner: refused (accessProblem) before the save, so
 * an owner can hand over to Staff only once someone else is an Owner.
 */
export async function accessProblem(db: Db, organizationId: string, team: readonly Stylist[]): Promise<"lastOwner" | null> {
  if (!team.some((s) => s.userId && s.access === "staff")) return null; // nobody moved to Staff
  const users = await db.user.findMany({
    where: { organizationId, role: { in: ["admin", "member"] } },
    select: { id: true, role: true },
  });
  const after = new Map(users.map((u) => [u.id, u.role]));
  for (const s of team) {
    if (s.userId && s.access && after.has(s.userId)) after.set(s.userId, s.access === "owner" ? "admin" : "member");
  }
  const owners = (m: Map<string, string>) => [...m.values()].filter((r) => r === "admin").length;
  const before = owners(new Map(users.map((u) => [u.id, u.role])));
  return before > 0 && owners(after) === 0 ? "lastOwner" : null;
}

/** Each signed-in person's role, and each open invitation's, as the list says. */
export async function applyAccess(db: Db, organizationId: string, team: readonly Stylist[]): Promise<void> {
  for (const s of team) {
    if (!s.access) continue;
    const role = s.access === "owner" ? "admin" : "member";
    if (s.userId) {
      await db.user.updateMany({ where: { id: s.userId, organizationId, role: { in: ["admin", "member"] } }, data: { role } });
    } else if (s.id) {
      await db.invitation.updateMany({ where: { organizationId, technicianId: s.id, acceptedAt: null, revokedAt: null }, data: { role } });
    }
  }
}

/** Whose place on the team a login is: their technician id, or null. */
export async function ownTechnicianId(organizationId: string, userId: string): Promise<string | null> {
  const t = await prisma.technician.findFirst({ where: { organizationId, userId, archivedAt: null }, select: { id: true } });
  return t?.id ?? null;
}
