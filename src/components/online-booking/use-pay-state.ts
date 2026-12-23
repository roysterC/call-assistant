"use client";

/**
 * Waiting to hear that a deposit is paid, on a page that did not take it:
 * Stripe's page is in another tab, or its word has not arrived yet. Asked
 * every few seconds while the page can be seen, and at once on coming back
 * to it.
 */

import { useEffect, useState } from "react";
import type { PayState } from "@/lib/deposits/payments";

const EVERY_MS = 4000;

/** What the page heard: where the payment stands, and whether the confirmation text went (or is on its way). */
export interface HeardPay {
  state: PayState;
  textSent: boolean;
}

export function usePayState(token: string, waiting: boolean): HeardPay | null {
  const [heard, setHeard] = useState<HeardPay | null>(null);
  const over = !waiting || (heard !== null && heard.state !== "awaiting");
  useEffect(() => {
    if (over) return;
    let gone = false;
    const ask = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch(`/api/pay/${encodeURIComponent(token)}`, { cache: "no-store" });
        if (!res.ok || gone) return;
        const body = (await res.json()) as HeardPay;
        if (!gone && body.state) setHeard(body);
      } catch {
        // Offline for a moment: asked again shortly.
      }
    };
    const timer = setInterval(ask, EVERY_MS);
    document.addEventListener("visibilitychange", ask);
    void ask();
    return () => {
      gone = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ask);
    };
  }, [token, over]);
  return heard;
}
