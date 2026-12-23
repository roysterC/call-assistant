"use client";

/**
 * The Enquire form (src/lib/enquiries.ts): for a service the salon marked
 * "Enquire", the client leaves their name and mobile, maybe an email and a
 * few words, and up to three photos, and the salon contacts them. It lands
 * on the salon's Callbacks page.
 *
 * Photos are made smaller on the phone before they are sent (a phone's
 * camera photo is several megabytes; the salon needs to see a design, not
 * print it), and the server shrinks them again.
 */

import { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, X } from "lucide-react";
import { CREAM, INK, MUTED, displayStyle } from "./fonts";
import { durationText } from "./format";
import { formatMoneyShort } from "@/lib/money";
import { FIELD, SalonSheet } from "./salon-sheet";
import styles from "./salon.module.css";

const MAX_PHOTOS = 3;
const SIDE = 2000;

export interface EnquireService {
  name: string;
  priceMinor: number | null;
  durationMinutes: number;
}

/** A photo made smaller for sending: a JPEG of at most SIDE pixels, or the file itself if it can't be. */
async function smaller(file: File): Promise<Blob> {
  if (file.size < 1_200_000 || !/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, SIDE / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * k);
    canvas.height = Math.round(bmp.height * k);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.86));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

type Photo = { key: string; file: File; url: string };

export function EnquireForm({
  slug,
  salonName,
  salonPhone,
  service,
  onClose,
}: {
  slug: string;
  salonName: string;
  salonPhone: string | null;
  /** The service asked about; null while closed. */
  service: EnquireService | null;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; field?: string } | null>(null);
  const [sent, setSent] = useState<{ name: string; phone: string; service: string; photos: number; emailed: boolean } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const company = useRef<HTMLInputElement>(null);
  const open = service !== null;

  // A new service: a fresh form, keeping who they are.
  useEffect(() => {
    if (!open) return;
    setSent(null);
    setError(null);
    setNote("");
    setPhotos((list) => {
      list.forEach((p) => URL.revokeObjectURL(p.url));
      return [];
    });
  }, [open, service?.name]);

  const add = (files: FileList | null) => {
    if (!files) return;
    const room = MAX_PHOTOS - photos.length;
    const picked = [...files].filter((f) => f.type.startsWith("image/")).slice(0, room);
    setPhotos((list) => [...list, ...picked.map((file) => ({ key: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))]);
    if (error?.field === "photos") setError(null);
  };
  const removePhoto = (key: string) =>
    setPhotos((list) => {
      const p = list.find((x) => x.key === key);
      if (p) URL.revokeObjectURL(p.url);
      return list.filter((x) => x.key !== key);
    });

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service || busy) return;
    setBusy(true);
    setError(null);
    try {
      const form = new FormData();
      form.append("service", service.name);
      form.append("name", name);
      form.append("phone", phone);
      form.append("email", email);
      form.append("note", note);
      form.append("company", company.current?.value ?? "");
      for (const p of photos) {
        const blob = await smaller(p.file);
        form.append("photos", blob, blob === p.file ? p.file.name : p.file.name.replace(/\.\w+$/, "") + ".jpg");
      }
      const res = await fetch(`/api/book/${slug}/enquiries`, { method: "POST", body: form });
      const body = (await res.json().catch(() => ({}))) as { error?: string; field?: string; emailed?: boolean };
      if (!res.ok) {
        setError({ text: body.error ?? "Your enquiry didn't send. Try again.", field: body.field });
        return;
      }
      setSent({ name: name.trim().split(/\s+/)[0], phone: phone.trim(), service: service.name, photos: photos.length, emailed: Boolean(body.emailed) && Boolean(email.trim()) });
    } catch {
      setError({ text: "Your enquiry didn't send. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  };

  const invalid = (f: string) => (error?.field === f ? { "aria-invalid": true, "aria-describedby": "enquire-error" } : {});
  const meta = service ? [service.priceMinor !== null ? `From ${formatMoneyShort(service.priceMinor)}` : null, durationText(service.durationMinutes)].filter(Boolean).join(" · ") : "";

  return (
    <SalonSheet open={open} onClose={onClose} label={sent ? "Enquiry sent" : `Enquire about ${service?.name ?? ""}`} busy={busy}>
      {sent ? (
        <div className="flex flex-col items-start gap-4 pr-12 md:pr-0" aria-live="polite">
          <span className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
            <Check className="h-7 w-7" strokeWidth={2.6} aria-hidden="true" />
          </span>
          <p className="m-0 text-[40px] leading-[0.95]" style={displayStyle}>
            Sent. Thanks, {sent.name}
          </p>
          <p className="m-0 text-[17px] leading-relaxed">
            {salonName} will contact you on <b className="whitespace-nowrap font-semibold tabular-nums">{sent.phone}</b> about {sent.service}.
          </p>
          {(sent.photos > 0 || sent.emailed) && (
            <p className="m-0 text-[15px] leading-relaxed" style={{ color: MUTED }}>
              {sent.photos > 0 ? `Your ${sent.photos === 1 ? "photo went" : `${sent.photos} photos went`} with it. ` : ""}
              {sent.emailed ? "We've emailed you a copy." : ""}
            </p>
          )}
          {salonPhone && (
            <p className="m-0 text-[15px]" style={{ color: MUTED }}>
              Can&rsquo;t wait?{" "}
              <a href={`tel:${salonPhone.replace(/\s+/g, "")}`} className="font-semibold tabular-nums underline decoration-[1.5px] underline-offset-4" style={{ color: INK }}>
                Call {salonPhone}
              </a>
            </p>
          )}
          <button
            type="button"
            onClick={onClose}
            className={`${styles.press} mt-2 inline-flex min-h-[52px] items-center rounded-full px-6 text-base font-semibold`}
            style={{ background: INK, color: CREAM }}
          >
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={send} noValidate className="flex flex-col gap-5">
          <div className="pr-12">
            <p className="m-0 text-[34px] leading-[0.95] md:text-[40px]" style={displayStyle}>
              {service?.name}
            </p>
            {meta && (
              <p className="m-0 mt-2 text-[15px] tabular-nums" style={{ color: MUTED }}>
                {meta}
              </p>
            )}
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">Your name</span>
            <input className={FIELD} style={{ borderColor: INK }} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" required maxLength={60} {...invalid("name")} />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">Mobile</span>
            <input className={`${FIELD} tabular-nums`} style={{ borderColor: INK }} value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" required {...invalid("phone")} />
            <span className="text-[13px]" style={{ color: MUTED }}>We&rsquo;ll call or message you on this number.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">
              Email <span className="font-medium" style={{ color: MUTED }}>(optional)</span>
            </span>
            <input className={FIELD} style={{ borderColor: INK }} value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" autoComplete="email" {...invalid("email")} />
            <span className="text-[13px]" style={{ color: MUTED }}>We&rsquo;ll email you a copy, so you have it to hand.</span>
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">Anything we should know?</span>
            <textarea className={`${FIELD} min-h-[104px] resize-y py-3`} style={{ borderColor: INK }} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} {...invalid("note")} />
          </label>

          <div className="flex flex-col gap-2">
            <span id="enquire-photos" className="text-[15px] font-semibold">
              Photos <span className="font-medium" style={{ color: MUTED }}>(optional)</span>
            </span>
            <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => { add(e.target.files); e.target.value = ""; }} />
            <ul className="m-0 grid list-none grid-cols-3 gap-2.5 p-0" aria-labelledby="enquire-photos">
              {photos.map((p, i) => (
                <li key={p.key} className="relative aspect-square overflow-hidden rounded-[14px] border-[1.5px]" style={{ borderColor: INK }}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p.url} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
                  <button
                    type="button"
                    onClick={() => removePhoto(p.key)}
                    aria-label={`Remove photo ${i + 1}`}
                    className={`${styles.press} absolute right-1 top-1 flex h-11 w-11 items-center justify-center`}
                  >
                    <span className="flex h-7 w-7 items-center justify-center rounded-full" style={{ background: INK, color: CREAM }}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </span>
                  </button>
                </li>
              ))}
              {photos.length < MAX_PHOTOS && (
                <li>
                  <button
                    type="button"
                    onClick={() => picker.current?.click()}
                    className={`${styles.pressWide} flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-[14px] border-[1.5px] border-dashed bg-white text-[14px] font-semibold`}
                    style={{ borderColor: "rgb(22 18 26 / 0.45)" }}
                    {...invalid("photos")}
                  >
                    <ImagePlus className="h-6 w-6" aria-hidden="true" />
                    Add
                  </button>
                </li>
              )}
            </ul>
            <span className="text-[13px]" style={{ color: MUTED }}>Up to 3, as JPEG, PNG or WebP. A design you like, or your nails as they are now.</span>
          </div>

          {/* For bots: a person never sees it. */}
          <input ref={company} name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-px w-px opacity-0" />

          {error && (
            <p id="enquire-error" role="alert" className="m-0 rounded-[14px] px-4 py-3 text-[15px] font-medium" style={{ background: "#FDECEA", color: "#8A1C12" }}>
              {error.text}
            </p>
          )}

          <div className="flex flex-col gap-2.5">
            <button
              type="submit"
              disabled={busy}
              className={`${styles.press} flex min-h-[56px] items-center justify-center rounded-full text-[17px] font-bold disabled:opacity-60`}
              style={{ background: INK, color: CREAM }}
            >
              {busy ? "Sending…" : "Send"}
            </button>
            <span className="text-center text-[13px]" style={{ color: MUTED }}>
              Only used to contact you about this.
            </span>
          </div>
        </form>
      )}
    </SalonSheet>
  );
}
