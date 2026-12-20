/**
 * Clients' reviews of a salon, left on its website (the Reviews section of
 * src/components/online-booking/salon-site.tsx).
 *
 * A review goes up the moment it is sent: nobody approves it. A name and an
 * email are required; the page shows the first name and an initial, and
 * never the email. When the email matches a past visit to the salon, the
 * review is marked Visited, with what they had and with whom.
 *
 * The salon can reply to a review and report one that breaks the rules; it
 * can never edit or hide one. Kikai decides on reports (Review.hiddenAt).
 * The client is emailed a link to change or delete their review.
 */

import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import type { PublicReview, PublicReviews } from "@/lib/online-booking/catalogue";

export const REVIEW_TEXT_MAX = 1000;
export const REVIEW_NAME_MAX = 60;
export const REVIEW_REPLY_MAX = 600;
/** Reviews the page shows before Show more. */
export const REVIEWS_SHOWN = 3;
/** Reviews sent with the page; Show more asks for more past these. */
export const REVIEWS_LOADED = 24;
export { RATING_FROM } from "@/lib/online-booking/catalogue";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "Sarah Kent" → "Sarah K."; "Sarah" → "Sarah". */
export function shownName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const initial = [...last].find((c) => /\p{L}/u.test(c));
  return initial ? `${first} ${initial.toUpperCase()}.` : first;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type ReviewInput = { rating: unknown; text: unknown; name: unknown; email: unknown };
export type ParsedReview = { rating: number; text: string; name: string; email: string };

/** The review as sent, checked; or what is wrong with it, said to the client. */
export function parseReview(raw: ReviewInput): { ok: true; review: ParsedReview } | { ok: false; error: string } {
  const rating = typeof raw.rating === "number" ? raw.rating : Number(raw.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return { ok: false, error: "Choose a rating from one to five stars." };
  const text = typeof raw.text === "string" ? raw.text.replace(/\r\n/g, "\n").trim() : "";
  if (text.length < 2) return { ok: false, error: "Say a few words about how it went." };
  if (text.length > REVIEW_TEXT_MAX) return { ok: false, error: `Keep it under ${REVIEW_TEXT_MAX} characters.` };
  const name = typeof raw.name === "string" ? raw.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, error: "Add your name." };
  if (name.length > REVIEW_NAME_MAX) return { ok: false, error: "That name is too long." };
  const email = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 200) return { ok: false, error: "Add the email you use with the salon." };
  return { ok: true, review: { rating, text, name, email } };
}

type Row = {
  id: string;
  rating: number;
  text: string;
  name: string;
  createdAt: Date;
  visitedAt: Date | null;
  visitService: string | null;
  visitWith: string | null;
  reply: string | null;
};

const ROW = {
  id: true,
  rating: true,
  text: true,
  name: true,
  createdAt: true,
  visitedAt: true,
  visitService: true,
  visitWith: true,
  reply: true,
} as const;

export function publicReview(r: Row): PublicReview {
  return {
    id: r.id,
    rating: r.rating,
    text: r.text,
    name: shownName(r.name),
    at: r.createdAt.toISOString(),
    visit: r.visitedAt ? { service: r.visitService, with: r.visitWith } : null,
    reply: r.reply,
  };
}

/** What the salon's page shows: the count, the average, and the newest. */
export async function publicReviews(organizationId: string, take = REVIEWS_LOADED): Promise<PublicReviews> {
  const where = { organizationId, hiddenAt: null };
  const [agg, rows] = await Promise.all([
    prisma.review.aggregate({ where, _count: { _all: true }, _avg: { rating: true } }),
    prisma.review.findMany({ where, orderBy: { createdAt: "desc" }, take, select: ROW }),
  ]);
  const count = agg._count._all;
  const avg = agg._avg.rating;
  return { count, average: count && avg !== null ? Math.round(avg * 10) / 10 : null, latest: rows.map(publicReview) };
}

/** More, for Show more: those after the `skip` newest. */
export async function moreReviews(organizationId: string, skip: number, take = 12): Promise<PublicReview[]> {
  const rows = await prisma.review.findMany({
    where: { organizationId, hiddenAt: null },
    orderBy: { createdAt: "desc" },
    skip: Math.max(0, Math.floor(skip)),
    take: Math.min(48, Math.max(1, take)),
    select: ROW,
  });
  return rows.map(publicReview);
}

/**
 * Their most recent visit to the salon, by the email on their client record:
 * one that has happened, and was not cancelled or missed.
 */
export async function findVisit(
  organizationId: string,
  email: string,
  now = new Date()
): Promise<{ at: Date; service: string | null; with: string | null } | null> {
  const appt = await prisma.appointment.findFirst({
    where: {
      organizationId,
      startsAt: { lte: now },
      status: { in: ["booked", "completed"] },
      lead: { email: { equals: email, mode: "insensitive" }, anonymisedAt: null },
    },
    orderBy: { startsAt: "desc" },
    select: { startsAt: true, serviceText: true, stylistName: true },
  });
  if (!appt) return null;
  return { at: appt.startsAt, service: appt.serviceText.trim() || null, with: appt.stylistName.trim() || null };
}

/** Post a review. It shows at once. Returns it, and the secret for the client's change-or-delete link. */
export async function createReview(organizationId: string, review: ParsedReview) {
  const visit = await findVisit(organizationId, review.email);
  const token = randomBytes(24).toString("base64url");
  const row = await prisma.review.create({
    data: {
      organizationId,
      rating: review.rating,
      text: review.text,
      name: review.name,
      email: review.email,
      visitedAt: visit?.at ?? null,
      visitService: visit?.service ?? null,
      visitWith: visit?.with ?? null,
      tokenHash: hashToken(token),
    },
    select: ROW,
  });
  return { review: publicReview(row), token };
}

/** The review a change-or-delete link is for, with its salon; null when gone. */
export async function reviewByToken(token: unknown) {
  if (typeof token !== "string" || token.length < 20 || token.length > 100) return null;
  return prisma.review.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      ...ROW,
      organizationId: true,
      organization: { select: { slug: true, name: true, settings: { select: { businessName: true, siteBrandColor: true } } } },
    },
  });
}

/** The client changes their review from the link: rating and words, never the visit it matched. */
export async function changeReview(token: string, input: { rating: unknown; text: unknown }) {
  const found = await reviewByToken(token);
  if (!found) return { ok: false as const, status: 404, error: "This review has been deleted." };
  const parsed = parseReview({ rating: input.rating, text: input.text, name: found.name, email: "kept@example.com" });
  if (!parsed.ok) return { ok: false as const, status: 400, error: parsed.error };
  await prisma.review.update({ where: { id: found.id }, data: { rating: parsed.review.rating, text: parsed.review.text } });
  return { ok: true as const, organizationId: found.organizationId };
}

export async function deleteReview(token: string) {
  const found = await reviewByToken(token);
  if (!found) return { ok: false as const, status: 404, error: "This review has already been deleted." };
  await prisma.review.delete({ where: { id: found.id } });
  return { ok: true as const, organizationId: found.organizationId };
}

/** The salon's own list, newest first: everything the page shows, plus the email and any report. */
export async function salonReviews(organizationId: string) {
  const rows = await prisma.review.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 300,
    select: { ...ROW, email: true, repliedAt: true, repliedBy: true, reportedAt: true, reportReason: true, hiddenAt: true },
  });
  return rows.map((r) => ({
    ...publicReview(r),
    fullName: r.name,
    email: r.email,
    repliedAt: r.repliedAt?.toISOString() ?? null,
    repliedBy: r.repliedBy,
    reportedAt: r.reportedAt?.toISOString() ?? null,
    reportReason: r.reportReason,
    hidden: Boolean(r.hiddenAt),
  }));
}

/** The salon's reply: set, changed, or taken away (empty). */
export async function replyToReview(organizationId: string, id: string, reply: unknown, by: string) {
  const text = typeof reply === "string" ? reply.replace(/\r\n/g, "\n").trim() : "";
  if (text.length > REVIEW_REPLY_MAX) return { ok: false as const, error: `Keep it under ${REVIEW_REPLY_MAX} characters.` };
  const res = await prisma.review.updateMany({
    where: { id, organizationId },
    data: text ? { reply: text, repliedAt: new Date(), repliedBy: by } : { reply: null, repliedAt: null, repliedBy: null },
  });
  return res.count ? { ok: true as const } : { ok: false as const, error: "Not found" };
}

/** The salon reports a review that breaks the rules; Kikai decides. It stays up meanwhile. */
export async function reportReview(organizationId: string, id: string, reason: unknown) {
  const text = typeof reason === "string" ? reason.trim().slice(0, 500) : "";
  if (!text) return { ok: false as const, error: "Say what's wrong with it." };
  const res = await prisma.review.updateMany({ where: { id, organizationId, reportedAt: null }, data: { reportedAt: new Date(), reportReason: text } });
  return res.count ? { ok: true as const } : { ok: false as const, error: "It has already been reported." };
}
