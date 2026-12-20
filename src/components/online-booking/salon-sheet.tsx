"use client";

/**
 * A form over the salon's page (the Enquire form, Leave a review): a sheet
 * up from the bottom on a phone, a dialog in the middle on anything wider.
 *
 * The browser's own <dialog>: it keeps focus inside, closes on Esc, and
 * gives focus back to what opened it. A tap on the dimmed page closes it
 * too, unless something is being sent.
 */

import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { CREAM, INK, TEXT } from "./fonts";
import styles from "./salon.module.css";

export function SalonSheet({
  open,
  onClose,
  label,
  busy = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** What it is, for a screen reader ("Leave a review"). */
  label: string;
  /** Something is being sent: it stays open. */
  busy?: boolean;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        // The backdrop is the dialog itself, outside its panel.
        if (e.target === e.currentTarget && !busy) onClose();
      }}
      className={`${styles.root} ${styles.sheet} fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-transparent p-0 text-left`}
      style={{ color: INK, fontFamily: TEXT }}
    >
      {open && (
        <div
          className={`${styles.sheetPanel} fixed inset-x-0 bottom-0 flex max-h-[92dvh] flex-col overflow-y-auto rounded-t-[28px] border-t-[1.5px] px-5 pb-[calc(1.75rem+env(safe-area-inset-bottom))] pt-6 md:inset-x-auto md:bottom-auto md:left-1/2 md:top-1/2 md:max-h-[88dvh] md:w-[520px] md:-translate-x-1/2 md:-translate-y-1/2 md:rounded-[28px] md:border-[1.5px] md:p-8`}
          style={{ background: CREAM, borderColor: INK, boxShadow: "0 30px 80px -30px rgba(22,18,26,.55)" }}
        >
          <span aria-hidden="true" className="mx-auto -mt-2 mb-3 block h-[5px] w-11 shrink-0 rounded-full opacity-25 md:hidden" style={{ background: INK }} />
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
            className={`${styles.press} absolute right-4 top-4 flex h-11 w-11 items-center justify-center rounded-full border-[1.5px] bg-white disabled:opacity-50`}
            style={{ borderColor: INK }}
          >
            <X className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** A labelled field in a sheet: 52px tall on a phone, ink-bordered, with its error under it. */
export const FIELD =
  "w-full min-h-[52px] rounded-[14px] border-[1.5px] bg-white px-3.5 text-[17px] leading-snug outline-none placeholder:text-[#5A4F63] focus-visible:border-[#16121A] focus-visible:ring-[3px] focus-visible:ring-[#16121A]/25 aria-invalid:border-[#B42318]";
