import { NextRequest, NextResponse } from "next/server";
import { loadOnlineSalon } from "@/lib/online-booking";
import { clientIpFromHeaders, rateLimit } from "@/lib/rate-limit";
import { salonUrlsHere } from "@/lib/booking-host-server";
import { linkOrigin } from "@/lib/app-origin";
import {
  createEnquiry,
  ENQUIRY_PHOTO_BYTES,
  ENQUIRY_PHOTOS_MAX,
  EnquiryPhotoError,
  parseEnquiry,
  shrinkEnquiryPhoto,
} from "@/lib/enquiries";

/**
 * An enquiry from the salon's page about a service marked "Enquire"
 * (src/lib/enquiries.ts): name, mobile, an optional email and message, and
 * up to three photos, as multipart. It becomes a callback the salon answers
 * by calling or messaging the client.
 *
 * Public by design: rate-limited by address and by number, with a field no
 * person fills in to catch form-filling bots, and only for a service the
 * page lists as Enquire.
 */
export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const ip = clientIpFromHeaders(req.headers);
  if (!rateLimit("enquiry-write", ip, { tokens: 5, refillPerSecond: 1 / 60 }).allowed) {
    return NextResponse.json({ error: "Too many enquiries from here. Please wait a few minutes." }, { status: 429 });
  }
  const length = Number(req.headers.get("content-length") ?? 0);
  if (length > ENQUIRY_PHOTOS_MAX * ENQUIRY_PHOTO_BYTES + 256 * 1024) {
    return NextResponse.json({ error: "Those photos are too big together. Try smaller copies." }, { status: 413 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "That didn't arrive. Try again." }, { status: 400 });
  }
  const text = (k: string) => (typeof form.get(k) === "string" ? String(form.get(k)) : "");
  // The hidden field: a person never sees it, a bot fills everything.
  if (text("company").trim()) return NextResponse.json({ error: "Invalid request" }, { status: 400 });

  const parsed = parseEnquiry({ service: text("service"), name: text("name"), phone: text("phone"), email: text("email"), note: text("note") });
  if (!parsed.ok) return NextResponse.json({ error: parsed.error, field: parsed.field }, { status: 400 });
  if (!rateLimit("enquiry-write-phone", parsed.enquiry.phone, { tokens: 3, refillPerSecond: 1 / 600 }).allowed) {
    return NextResponse.json({ error: "We've had a few enquiries from this number already. The salon will be in touch." }, { status: 429 });
  }

  const { slug } = await params;
  const online = await loadOnlineSalon(slug, { photos: false });
  if (!online) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const service = online.salon.menu.find((s) => s.mode === "enquire" && s.name === parsed.enquiry.service);
  if (!service) {
    return NextResponse.json({ error: "That service can't be asked about online any more. Please contact the salon." }, { status: 400 });
  }

  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  if (files.length > ENQUIRY_PHOTOS_MAX) {
    return NextResponse.json({ error: `Send up to ${ENQUIRY_PHOTOS_MAX} photos.`, field: "photos" }, { status: 400 });
  }
  let photos: Buffer[];
  try {
    photos = await Promise.all(
      files.map(async (f) => shrinkEnquiryPhoto({ name: f.name, type: f.type, size: f.size, data: Buffer.from(await f.arrayBuffer()) }))
    );
  } catch (e) {
    if (e instanceof EnquiryPhotoError) return NextResponse.json({ error: e.message, field: "photos" }, { status: 400 });
    throw e;
  }

  try {
    const urls = await salonUrlsHere(online.salon.slug);
    const pageUrl = urls.absoluteHome ?? `${linkOrigin(req.nextUrl.origin)}/s/${online.salon.slug}`;
    const result = await createEnquiry(
      { organizationId: online.organizationId, name: online.salon.name, phone: online.salon.phone, pageUrl },
      { ...parsed.enquiry, service: service.name },
      photos
    );
    return NextResponse.json({ ok: true, emailed: result.emailed }, { status: 201 });
  } catch (err) {
    console.error("[ENQUIRY] Could not file an enquiry:", err);
    const call = online.salon.phone ? ` Please call ${online.salon.phone}.` : "";
    return NextResponse.json({ error: `Sorry, something went wrong and your enquiry didn't send.${call}` }, { status: 500 });
  }
}
