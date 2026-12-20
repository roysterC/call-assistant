"use client";

/**
 * A client changing or deleting their review (src/app/(salon)/your-review),
 * in the look of the salon's page: its colour, cream, ink.
 */

import { useState } from "react";
import { Check } from "lucide-react";
import { CREAM, INK, MUTED, TEXT, displayStyle, salonFontVars } from "./fonts";
import { Star } from "./salon-bits";
import { FIELD } from "./salon-sheet";
import styles from "./salon.module.css";

const BUTTON = `${styles.press} inline-flex min-h-[52px] items-center justify-center rounded-full px-6 text-base font-semibold disabled:opacity-60`;

export function YourReview({
  token,
  review,
  salonName,
  salonPath,
  style,
}: {
  token: string;
  review: { rating: number; text: string; name: string } | null;
  salonName: string | null;
  salonPath: string | null;
  style: React.CSSProperties;
}) {
  const [rating, setRating] = useState(review?.rating ?? 0);
  const [text, setText] = useState(review?.text ?? "");
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<"editing" | "saved" | "deleted" | "confirmDelete">(review ? "editing" : "deleted");

  const send = async (method: "PATCH" | "DELETE") => {
    setBusy(method === "PATCH" ? "save" : "delete");
    setError(null);
    try {
      const res = await fetch(`/api/your-review/${encodeURIComponent(token)}`, {
        method,
        headers: { "content-type": "application/json" },
        body: method === "PATCH" ? JSON.stringify({ rating, text }) : undefined,
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(body.error ?? "That didn't work. Try again.");
        return;
      }
      setState(method === "PATCH" ? "saved" : "deleted");
    } catch {
      setError("That didn't work. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  };

  const back = salonPath && salonName && (
    <a href={salonPath} className="text-[15px] font-semibold underline decoration-[1.5px] underline-offset-4">
      Back to {salonName}
    </a>
  );

  return (
    <main
      className={`${salonFontVars} ${styles.root} flex h-dvh justify-center overflow-y-auto px-5 py-10 antialiased md:items-center`}
      style={{ ...style, background: "color-mix(in srgb, var(--brand) 16%, #FFF4E8)", color: INK, fontFamily: TEXT }}
    >
      <div className="flex w-full max-w-[520px] flex-col gap-6 self-start rounded-[28px] border-[1.5px] p-6 md:self-auto md:p-8" style={{ background: CREAM, borderColor: INK }}>
        {state === "deleted" || state === "saved" ? (
          <div className="flex flex-col items-start gap-4" aria-live="polite">
            <span className="flex h-14 w-14 items-center justify-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
              <Check className="h-7 w-7" strokeWidth={2.6} aria-hidden="true" />
            </span>
            <p className="m-0 text-[40px] leading-[0.95]" style={displayStyle}>
              {state === "saved" ? "Saved" : review ? "Deleted" : "This review is gone"}
            </p>
            <p className="m-0 text-[17px] leading-relaxed">
              {state === "saved"
                ? "Your review shows the change now."
                : review
                  ? "Your review is off the page."
                  : "It has been deleted, or this link isn't right."}
            </p>
            {back}
          </div>
        ) : (
          <>
            <div>
              <p className="m-0 text-[34px] leading-[0.95] md:text-[40px]" style={displayStyle}>
                Your review
              </p>
              {salonName && (
                <p className="m-0 mt-2 text-[15px]" style={{ color: MUTED }}>
                  Of {salonName}, as {review!.name}
                </p>
              )}
            </div>
            <fieldset className="m-0 border-0 p-0">
              <legend className="mb-1.5 p-0 text-[15px] font-semibold">Your rating</legend>
              <div className="-ml-1 flex">
                {[1, 2, 3, 4, 5].map((i) => (
                  <label key={i} className="flex h-12 w-12 cursor-pointer items-center justify-center rounded-full has-[:focus-visible]:outline has-[:focus-visible]:outline-[3px] has-[:focus-visible]:outline-[#16121A]">
                    <input type="radio" name="rating" value={i} checked={rating === i} onChange={() => setRating(i)} className="sr-only" />
                    <span className="sr-only">{i === 1 ? "1 star" : `${i} stars`}</span>
                    <Star on={i <= rating} size={34} color={INK} />
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1.5">
              <span className="text-[15px] font-semibold">How did it go?</span>
              <textarea className={`${FIELD} min-h-[132px] resize-y py-3`} style={{ borderColor: INK }} value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} rows={5} />
            </label>
            {error && (
              <p role="alert" className="m-0 rounded-[14px] px-4 py-3 text-[15px] font-medium" style={{ background: "#FDECEA", color: "#8A1C12" }}>
                {error}
              </p>
            )}
            {state === "confirmDelete" ? (
              <div className="flex flex-col gap-3 rounded-[20px] border-[1.5px] p-4" style={{ borderColor: INK }}>
                <p className="m-0 text-[17px] font-semibold">Delete your review? It can&rsquo;t be brought back.</p>
                <div className="flex flex-wrap gap-2.5">
                  <button type="button" onClick={() => void send("DELETE")} disabled={busy !== null} className={BUTTON} style={{ background: "#B42318", color: "#fff" }}>
                    {busy === "delete" ? "Deleting…" : "Delete it"}
                  </button>
                  <button type="button" onClick={() => setState("editing")} disabled={busy !== null} className={`${BUTTON} border-[1.5px] bg-white`} style={{ borderColor: INK }}>
                    Keep it
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <button type="button" onClick={() => void send("PATCH")} disabled={busy !== null} className={BUTTON} style={{ background: INK, color: CREAM }}>
                  {busy === "save" ? "Saving…" : "Save changes"}
                </button>
                <button
                  type="button"
                  onClick={() => setState("confirmDelete")}
                  className="inline-flex min-h-11 items-center text-[15px] font-semibold underline decoration-[1.5px] underline-offset-4"
                  style={{ color: "#8A1C12" }}
                >
                  Delete review
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
