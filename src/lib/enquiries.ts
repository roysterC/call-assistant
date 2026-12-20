/**
 * Enquiries from a salon's website: a client asks about a service the salon
 * marked "Enquire" (Settings › Services) rather than booking it. There is no
 * chat to answer in, so an enquiry is a callback (channel "enquiry"): the
 * salon calls or messages the client back on the number they gave.
 *
 * Up to ENQUIRY_PHOTOS_MAX photos can come with one (a design they like,
 * their nails as they are now). Each is shrunk to one WebP of at most
 * ENQUIRY_PHOTO_SIDE pixels and kept as a ChatPhoto (channel "enquiry",
 * conversationId the callback's id), so it is private to the salon, served
 * by /api/chat-photos/[id], and gone with the salon. They are deleted once
 * they have done their job (deleteOldEnquiryPhotos, run nightly): 30 days
 * after the callback is marked done, 90 days after it came in otherwise, and
 * at once with a callback that has been deleted.
 *
 * Email is optional. Given, the client is sent a copy of what they asked.
 */

import sharp from "sharp";
import { prisma } from "@/lib/prisma";
import { clientForMessage } from "@/lib/client-link";
import { noticeNewCallback } from "@/lib/callback-notices";
import { normalisePhone } from "@/lib/phone";
import { actionEmail, sendEmail } from "@/lib/email";

export const ENQUIRY_PHOTOS_MAX = 3;
export const ENQUIRY_NOTE_MAX = 1000;
export const ENQUIRY_NAME_MAX = 60;
/** Bigger than any phone sends; refused before it is opened. */
export const ENQUIRY_PHOTO_BYTES = 15 * 1024 * 1024;
/** The longest side kept: enough to see a design on a laptop. */
const ENQUIRY_PHOTO_SIDE = 1600;
const ACCEPTED = new Set(["image/jpeg", "image/png", "image/webp"]);
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const KEEP_AFTER_DONE_DAYS = 30;
const KEEP_OPEN_DAYS = 90;

export type ParsedEnquiry = { service: string; name: string; phone: string; email: string | null; note: string };

/** The enquiry as sent, checked; or what is wrong with it, in words for the client. */
export function parseEnquiry(raw: {
  service: unknown;
  name: unknown;
  phone: unknown;
  email: unknown;
  note: unknown;
}): { ok: true; enquiry: ParsedEnquiry } | { ok: false; error: string; field?: string } {
  const service = typeof raw.service === "string" ? raw.service.trim() : "";
  if (!service) return { ok: false, error: "Choose what you're asking about." };
  const name = typeof raw.name === "string" ? raw.name.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, error: "Add your name.", field: "name" };
  if (name.length > ENQUIRY_NAME_MAX) return { ok: false, error: "That name is too long.", field: "name" };
  const phone = normalisePhone(typeof raw.phone === "string" ? raw.phone : "");
  if (!phone.ok) return { ok: false, error: phone.reason, field: "phone" };
  const emailIn = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : "";
  if (emailIn && (!EMAIL.test(emailIn) || emailIn.length > 200)) {
    return { ok: false, error: "That email doesn't look right. Check it, or leave it empty.", field: "email" };
  }
  const note = typeof raw.note === "string" ? raw.note.replace(/\r\n/g, "\n").trim() : "";
  if (note.length > ENQUIRY_NOTE_MAX) return { ok: false, error: `Keep it under ${ENQUIRY_NOTE_MAX} characters.`, field: "note" };
  return { ok: true, enquiry: { service, name, phone: phone.e164, email: emailIn || null, note } };
}

export class EnquiryPhotoError extends Error {}

/** One photo, shrunk to a single WebP: turned the way the camera held it, its location and other details dropped. */
export async function shrinkEnquiryPhoto(file: { name: string; type: string; size: number; data: Buffer }): Promise<Buffer> {
  if (file.size > ENQUIRY_PHOTO_BYTES) throw new EnquiryPhotoError(`${file.name} is too big. Try a smaller copy, or a screenshot of it.`);
  if (/\.hei[cf]$/i.test(file.name) || /heic|heif/i.test(file.type)) {
    throw new EnquiryPhotoError(`${file.name} is a HEIC photo. Choose it from your phone's photos, which sends it as a JPEG.`);
  }
  if (!ACCEPTED.has(file.type)) throw new EnquiryPhotoError(`${file.name} isn't a photo we can take. Use a JPEG, PNG or WebP.`);
  try {
    return await sharp(file.data, { limitInputPixels: 60_000_000 })
      .rotate()
      .resize({ width: ENQUIRY_PHOTO_SIDE, height: ENQUIRY_PHOTO_SIDE, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 78 })
      .toBuffer();
  } catch {
    throw new EnquiryPhotoError(`${file.name} couldn't be opened. Try another photo.`);
  }
}

/** What goes in the callback's note: the service and price line is shown from enquiryService. */
function noteFor(e: ParsedEnquiry, photos: number): string {
  const lines = [e.note || "No message."];
  if (e.email) lines.push(`Email: ${e.email}`);
  if (photos) lines.push(photos === 1 ? "Sent 1 photo." : `Sent ${photos} photos.`);
  return lines.join("\n");
}

/**
 * File an enquiry: the client (found by their number, or new), a callback on
 * the Callbacks page, its photos, a push to the salon, and a copy to the
 * client when they gave an email.
 */
export async function createEnquiry(
  salon: { organizationId: string; name: string; phone: string | null; pageUrl: string },
  e: ParsedEnquiry,
  photos: Buffer[]
): Promise<{ id: string; emailed: boolean }> {
  // A number typed into a form proves nothing: it never joins a stranger's record.
  const lead = await clientForMessage(salon.organizationId, e.phone, e.name, "website", { proof: "typed", clientId: null });
  if (e.email && !lead.email) {
    await prisma.lead.update({ where: { id: lead.id }, data: { email: e.email } }).catch(() => {});
  }
  const notes = noteFor(e, photos.length);
  const callback = await prisma.$transaction(async (tx) => {
    const row = await tx.callback.create({
      data: {
        organizationId: salon.organizationId,
        leadId: lead.id,
        assignedTo: "Team",
        scheduledAt: new Date(),
        notes,
        channel: "enquiry",
        enquiryService: e.service,
      },
      select: { id: true },
    });
    for (const data of photos) {
      await tx.chatPhoto.create({
        data: { organizationId: salon.organizationId, channel: "enquiry", conversationId: row.id, mediaType: "image/webp", data: new Uint8Array(data) },
      });
    }
    return row;
  });
  void noticeNewCallback(salon.organizationId, { id: callback.id, kind: "enquiry", clientName: e.name, notes: `${e.service}: ${e.note || "no message"}` });

  let emailed = false;
  if (e.email) {
    const first = e.name.split(" ")[0];
    const sent = await sendEmail(
      actionEmail({
        to: e.email,
        subject: `Your enquiry to ${salon.name}`,
        heading: `Thanks, ${first}`,
        lines: [
          `${salon.name} will contact you on ${e.phone} about ${e.service}.`,
          ...(e.note ? [`You asked: "${e.note}"`] : []),
          ...(photos.length ? [photos.length === 1 ? "You sent 1 photo with it." : `You sent ${photos.length} photos with it.`] : []),
          ...(salon.phone ? [`Can't wait? Call ${salon.phone}.`] : []),
        ],
        button: `Visit ${salon.name}`,
        url: salon.pageUrl,
        footer: `You're getting this because you sent an enquiry on ${salon.name}'s website. If that wasn't you, you can ignore it.`,
        salon: salon.name,
      })
    ).catch(() => ({ ok: false as const }));
    emailed = sent.ok;
  }
  return { id: callback.id, emailed };
}

/**
 * Photos that have done their job: those of enquiries marked done over 30
 * days ago, of any enquiry over 90 days old, and of enquiries deleted.
 */
export async function deleteOldEnquiryPhotos(now = new Date()): Promise<number> {
  const day = 24 * 60 * 60_000;
  const groups = await prisma.chatPhoto.groupBy({ by: ["conversationId"], where: { channel: "enquiry" } });
  if (groups.length === 0) return 0;
  const ids = groups.map((g) => g.conversationId);
  const live = await prisma.callback.findMany({
    where: { id: { in: ids } },
    select: { id: true, status: true, completedAt: true, createdAt: true },
  });
  const byId = new Map(live.map((c) => [c.id, c]));
  const done = ids.filter((id) => {
    const c = byId.get(id);
    if (!c) return true;
    if (c.status === "completed" && c.completedAt && now.getTime() - c.completedAt.getTime() > KEEP_AFTER_DONE_DAYS * day) return true;
    return now.getTime() - c.createdAt.getTime() > KEEP_OPEN_DAYS * day;
  });
  if (done.length === 0) return 0;
  const res = await prisma.chatPhoto.deleteMany({ where: { channel: "enquiry", conversationId: { in: done } } });
  return res.count;
}

/** The photos of some enquiries, by callback id: for the Callbacks page. */
export async function enquiryPhotoIds(callbackIds: string[]): Promise<Record<string, string[]>> {
  if (callbackIds.length === 0) return {};
  const rows = await prisma.chatPhoto.findMany({
    where: { channel: "enquiry", conversationId: { in: callbackIds } },
    orderBy: { createdAt: "asc" },
    select: { id: true, conversationId: true },
  });
  const out: Record<string, string[]> = {};
  for (const r of rows) (out[r.conversationId] ??= []).push(r.id);
  return out;
}
