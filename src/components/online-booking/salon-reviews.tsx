"use client";

/**
 * The Reviews section of a salon's page (src/lib/reviews.ts): the rating,
 * Leave a review, the three newest, then Show more. Each says its stars,
 * when, what they wrote, their first name and initial, what they had and
 * with whom when it matched a visit, and the salon's reply.
 *
 * A review goes up at once, nobody approves it, and the client is emailed a
 * link to change or delete it.
 */

import { useRef, useState } from "react";
import { Check } from "lucide-react";
import type { PublicReview, PublicReviews } from "@/lib/online-booking";
import { CREAM, INK, MUTED, displayStyle } from "./fonts";
import { Star, Stars, agoText } from "./salon-bits";
import { FIELD, SalonSheet } from "./salon-sheet";
import styles from "./salon.module.css";

const SHOWN = 3;
const MORE = 6;

const BUTTON = `${styles.press} inline-flex min-h-[52px] items-center justify-center gap-2 whitespace-nowrap rounded-full border-[1.5px] px-6 text-base font-semibold`;

function ReviewCard({ r, salonName }: { r: PublicReview; salonName: string }) {
  const visit = r.visit ? [r.visit.service, r.visit.with ? `with ${r.visit.with}` : null].filter(Boolean).join(" ") : null;
  return (
    <li className="flex min-w-0 flex-col gap-3 rounded-[24px] border-[1.5px] bg-white p-5 md:p-7" style={{ borderColor: INK }}>
      <div className="flex items-center justify-between gap-3">
        <Stars rating={r.rating} size={18} color={INK} />
        <time dateTime={r.at} className="text-[14px]" style={{ color: MUTED }}>
          {agoText(r.at)}
        </time>
      </div>
      <p className="m-0 whitespace-pre-line text-[17px] leading-normal [overflow-wrap:anywhere]">{r.text}</p>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[14px]">
        <b className="font-semibold">{r.name}</b>
        {r.visit && (
          <span className="inline-flex items-center gap-1" style={{ color: MUTED }}>
            <Check className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden="true" />
            Visited{visit ? ` · ${visit}` : ""}
          </span>
        )}
      </div>
      {r.reply && (
        <div className="rounded-[14px] px-3.5 py-3 text-[15px] leading-normal" style={{ background: "color-mix(in srgb, var(--brand) 9%, #fff)" }}>
          <b className="block font-semibold">Reply from {salonName}</b>
          <span className="whitespace-pre-line">{r.reply}</span>
        </div>
      )}
    </li>
  );
}

export function SalonReviews({
  slug,
  salonName,
  reviews,
  headingClass,
  wrapClass,
}: {
  slug: string;
  salonName: string;
  reviews: PublicReviews;
  headingClass: string;
  wrapClass: string;
}) {
  const [list, setList] = useState<PublicReview[]>(reviews.latest);
  const [count, setCount] = useState(reviews.count);
  const [average, setAverage] = useState(reviews.average);
  const [shown, setShown] = useState(SHOWN);
  const [loading, setLoading] = useState(false);
  const [writing, setWriting] = useState(false);

  const more = async () => {
    const next = shown + MORE;
    if (next > list.length && list.length < count) {
      setLoading(true);
      try {
        const res = await fetch(`/api/book/${slug}/reviews?skip=${list.length}`);
        const body = (await res.json()) as { reviews?: PublicReview[] };
        const seen = new Set(list.map((r) => r.id));
        setList((l) => [...l, ...(body.reviews ?? []).filter((r) => !seen.has(r.id))]);
      } catch {
        // Shows what it has; the button stays for another go.
      } finally {
        setLoading(false);
      }
    }
    setShown(next);
  };

  const posted = (r: PublicReview) => {
    setList((l) => [r, ...l]);
    setAverage(Math.round((((average ?? 0) * count + r.rating) / (count + 1)) * 10) / 10);
    setCount(count + 1);
  };

  const visible = list.slice(0, shown);
  const left = count - visible.length;

  return (
    <section id="reviews" className="scroll-mt-20 border-t-[1.5px]" style={{ borderColor: INK }}>
      <div className={`${wrapClass} flex flex-col gap-8 py-16 md:gap-12 md:py-28`}>
        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <h2 className={headingClass} style={displayStyle}>
            Reviews
          </h2>
          {count > 0 && (
            <div className="flex flex-wrap items-center gap-x-8 gap-y-5">
              {average !== null && (
                <div className="flex items-center gap-4">
                  <span className="text-[64px] leading-[0.85] tabular-nums md:text-[88px]" style={displayStyle}>
                    {average.toFixed(1)}
                  </span>
                  <span className="flex flex-col gap-1.5">
                    <Stars rating={average} size={22} color={INK} />
                    <span className="text-[15px] tabular-nums" style={{ color: MUTED }}>
                      from {count} {count === 1 ? "review" : "reviews"}
                    </span>
                  </span>
                </div>
              )}
              <button type="button" onClick={() => setWriting(true)} className={BUTTON} style={{ background: INK, color: CREAM, borderColor: INK }}>
                Leave a review
              </button>
            </div>
          )}
        </div>

        {count > 0 ? (
          <>
            <ul className="m-0 grid list-none items-start gap-3 p-0 md:grid-cols-3 md:gap-5">
              {visible.map((r) => (
                <ReviewCard key={r.id} r={r} salonName={salonName} />
              ))}
            </ul>
            {left > 0 && (
              <button
                type="button"
                onClick={() => void more()}
                disabled={loading}
                className={`${BUTTON} self-start bg-white disabled:opacity-60`}
                style={{ borderColor: INK }}
              >
                {loading ? "Loading…" : "Show more reviews"}
              </button>
            )}
          </>
        ) : (
          <div className="flex flex-col items-start gap-5 rounded-[24px] border-[1.5px] border-dashed p-6 md:p-10" style={{ borderColor: "rgb(22 18 26 / 0.45)" }}>
            <Stars rating={0} size={26} color={INK} label={false} />
            <p className="m-0 max-w-[36ch] text-[19px] leading-snug md:text-[22px]">
              <b>No reviews yet.</b> Been in to see us? Tell others how it went.
            </p>
            <button type="button" onClick={() => setWriting(true)} className={BUTTON} style={{ background: INK, color: CREAM, borderColor: INK }}>
              Leave the first review
            </button>
          </div>
        )}
      </div>
      <ReviewForm slug={slug} salonName={salonName} open={writing} onClose={() => setWriting(false)} onPosted={posted} />
    </section>
  );
}

function ReviewForm({
  slug,
  salonName,
  open,
  onClose,
  onPosted,
}: {
  slug: string;
  salonName: string;
  open: boolean;
  onClose: () => void;
  onPosted: (r: PublicReview) => void;
}) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const company = useRef<HTMLInputElement>(null);

  const close = () => {
    onClose();
    if (sent) {
      setSent(null);
      setRating(0);
      setText("");
    }
  };

  const post = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!rating) {
      setError("Choose a rating from one to five stars.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/book/${slug}/reviews`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ rating, text, name, email, company: company.current?.value ?? "" }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; review?: PublicReview; name?: string };
      if (!res.ok || !body.review) {
        setError(body.error ?? "Your review didn't post. Try again.");
        return;
      }
      onPosted(body.review);
      setSent(body.name ?? name.trim().split(/\s+/)[0]);
    } catch {
      setError("Your review didn't post. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const shown = hover || rating;
  return (
    <SalonSheet open={open} onClose={close} label={sent ? "Review posted" : "Leave a review"} busy={busy}>
      {sent ? (
        <div className="flex flex-col items-start gap-4 pr-12 md:pr-0" aria-live="polite">
          <span className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
            <Check className="h-7 w-7" strokeWidth={2.6} aria-hidden="true" />
          </span>
          <p className="m-0 text-[40px] leading-[0.95]" style={displayStyle}>
            Thanks, {sent}
          </p>
          <p className="m-0 text-[17px] leading-relaxed">Your review is up now.</p>
          <p className="m-0 text-[15px]" style={{ color: MUTED }}>
            We&rsquo;ve emailed you a link to change or delete it.
          </p>
          <button type="button" onClick={close} className={`${BUTTON} mt-2`} style={{ background: INK, color: CREAM, borderColor: INK }}>
            Done
          </button>
        </div>
      ) : (
        <form onSubmit={post} noValidate className="flex flex-col gap-5">
          <div className="pr-12">
            <p className="m-0 text-[34px] leading-[0.95] md:text-[40px]" style={displayStyle}>
              Leave a review
            </p>
            <p className="m-0 mt-2 text-[15px]" style={{ color: MUTED }}>
              For {salonName}
            </p>
          </div>
          <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
            <legend className="mb-1.5 p-0 text-[15px] font-semibold">Your rating</legend>
            <div className="-ml-1 flex" onMouseLeave={() => setHover(0)}>
              {[1, 2, 3, 4, 5].map((i) => (
                <label key={i} className="relative flex h-12 w-12 cursor-pointer items-center justify-center rounded-full has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-[#16121A]" onMouseEnter={() => setHover(i)}>
                  <input
                    type="radio"
                    name="rating"
                    value={i}
                    checked={rating === i}
                    onChange={() => {
                      setRating(i);
                      if (error?.startsWith("Choose a rating")) setError(null);
                    }}
                    className="sr-only"
                  />
                  <span className="sr-only">{i === 1 ? "1 star" : `${i} stars`}</span>
                  <Star on={i <= shown} size={34} color={INK} />
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">How did it go?</span>
            <textarea className={`${FIELD} min-h-[112px] resize-y py-3`} style={{ borderColor: INK }} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={4} required />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">Your name</span>
            <input className={FIELD} style={{ borderColor: INK }} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={60} required />
          </label>
          <label className="flex flex-col gap-1.5">
            <span className="text-[15px] font-semibold">Email</span>
            <input className={FIELD} style={{ borderColor: INK }} value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" autoComplete="email" required />
          </label>
          <input ref={company} name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" className="absolute -left-[9999px] h-px w-px opacity-0" />
          {error && (
            <p role="alert" className="m-0 rounded-[14px] px-4 py-3 text-[15px] font-medium" style={{ background: "#FDECEA", color: "#8A1C12" }}>
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={busy}
            className={`${styles.press} mt-1 flex min-h-[56px] items-center justify-center rounded-full text-[17px] font-bold disabled:opacity-60`}
            style={{ background: INK, color: CREAM }}
          >
            {busy ? "Posting…" : "Post review"}
          </button>
        </form>
      )}
    </SalonSheet>
  );
}
