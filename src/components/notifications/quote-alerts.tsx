"use client";

/**
 * "Quote needed" in the corner: a client is waiting for a price on designs
 * they sent (src/lib/quotes.ts). Checked every half minute and when the
 * window comes back into view; shown until it is opened, closed for now, or
 * answered by anyone at the salon.
 */

import { useCallback, useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Images, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { onServiceWorkerMessage } from "@/lib/push-client";
import { apiFetch, withAsOrg } from "@/lib/api-fetch";
import { Button } from "@/components/ui/button";
import { useT } from "@/components/providers/language-provider";
import type { OpenQuote } from "@/components/conversations/quote-panel";

/** Asks an open Conversations page to show a chat's quote: `detail` is { c, ch }. */
export const OPEN_QUOTE = "kikai:open-quote";

/** Tells the alert a quote is open on screen already, so it need not be shown: `detail` is the quote's id. */
const QUOTE_SEEN = "kikai:quote-seen";

const POLL_MS = 30_000;
const CLOSED_KEY = "kikai:closed-quotes";
const CHANNEL_LABEL: Record<string, string> = { whatsapp: "WhatsApp", instagram: "Instagram", facebook: "Messenger" };

function closedIds(): string[] {
  try {
    const raw = sessionStorage.getItem(CLOSED_KEY);
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
}

function rememberClosed(ids: string[]) {
  try {
    sessionStorage.setItem(CLOSED_KEY, JSON.stringify(ids));
  } catch {
    // Closed for this page only.
  }
}

/** The quote is open in the inbox: no need to point at it from the corner. */
export function quoteSeen(id: string) {
  const ids = closedIds();
  if (!ids.includes(id)) rememberClosed([...ids, id]);
  window.dispatchEvent(new CustomEvent(QUOTE_SEEN, { detail: id }));
}

/** Open a chat's quote: in place on Conversations, otherwise by going there. */
export function openQuote(channel: string, conversationId: string, pathname: string | null, push: (url: string) => void) {
  if (pathname?.startsWith("/conversations")) {
    window.dispatchEvent(new CustomEvent(OPEN_QUOTE, { detail: { c: conversationId, ch: channel } }));
  } else {
    push(withAsOrg(`/conversations?c=${encodeURIComponent(conversationId)}&ch=${encodeURIComponent(channel)}&quote=1`));
  }
}

export function QuoteAlerts() {
  const { t } = useT();
  const [quotes, setQuotes] = useState<OpenQuote[]>([]);
  // Closed for this browser tab: read once, as the alert first renders.
  const [closed, setClosed] = useState<string[]>(() => (typeof window === "undefined" ? [] : closedIds()));
  const router = useRouter();
  const pathname = usePathname();

  const load = useCallback(async () => {
    try {
      const res = await apiFetch("/api/quotes");
      if (!res.ok) return;
      const data = await res.json();
      setQuotes(Array.isArray(data.quotes) ? data.quotes : []);
    } catch {
      // Checked again shortly.
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- fetched from the server; its answer sets the state
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    const onShow = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", onShow);
    // A quote's push on this device: show it now, not at the next check.
    const stopSw = onServiceWorkerMessage((msg) => {
      if (msg.kind === "quote") void load();
    });
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      stopSw();
    };
  }, [load]);

  useEffect(() => {
    const seen = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      setClosed((all) => (all.includes(id) ? all : [...all, id]));
    };
    window.addEventListener(QUOTE_SEEN, seen);
    return () => window.removeEventListener(QUOTE_SEEN, seen);
  }, []);

  const close = (id: string) => {
    const next = closed.includes(id) ? closed : [...closed, id];
    setClosed(next);
    rememberClosed(next);
  };

  const showing = quotes.filter((q) => !closed.includes(q.id));
  // Always there, even empty: a live region that appears with its words in it is often not read out.
  if (showing.length === 0) return <section aria-label={t("quoteAlert.region")} aria-live="polite" />;
  const q = showing[0];
  const n = q.items.length;
  const who = q.clientName ?? t("quoteAlert.aClient");
  const channel = CHANNEL_LABEL[q.channel] ?? q.channel;

  return (
    <section
      aria-label={t("quoteAlert.region")}
      aria-live="polite"
    >
      {/* The same card as a new booking's, so the corner speaks one language. */}
      <article className="flex items-center gap-3 rounded-xl border-[1.5px] border-tea-green-400 bg-card p-3 shadow-raised animate-in fade-in-0 slide-in-from-bottom-2 motion-reduce:animate-none">
        {/* Their designs, or the quote icon when they only asked. */}
        {q.items.length === 0 && (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-tea-green-800 text-tea-green-200" aria-hidden="true">
            <Images className="h-4 w-4" />
          </span>
        )}
        <div className={cn("flex shrink-0", q.items.length === 0 && "hidden")}>
          {q.items.slice(0, 3).map((it) => (
            // eslint-disable-next-line @next/next/no-img-element -- a private, signed-in image
            <img
              key={it.photoId}
              src={withAsOrg(`/api/chat-photos/${it.photoId}`)}
              alt=""
              className="-mr-2.5 h-11 w-9 rounded-[9px] border-2 border-card bg-muted object-cover"
            />
          ))}
        </div>
        <div className={cn("min-w-0 flex-1", q.items.length > 0 && "pl-2.5")}>
          <p className="text-sm font-bold">{showing.length > 1 ? t("quoteAlert.titleMany", { n: showing.length }) : t("quoteAlert.title")}</p>
          <p className="truncate text-xs text-muted-foreground md:whitespace-normal">
            {n === 0
              ? t("quoteAlert.wantsPrice", { name: who, channel })
              : n === 1
                ? t("quoteAlert.sentOne", { name: who, channel })
                : t("quoteAlert.sentMany", { name: who, n, channel })}
          </p>
        </div>
        <Button
          size="sm"
          className="shrink-0 phone:h-11"
          onClick={() => {
            close(q.id);
            openQuote(q.channel, q.conversationId, pathname, router.push);
          }}
        >
          {t("quoteAlert.quoteNow")}
        </Button>
        <button
          type="button"
          onClick={() => {
            close(q.id);
            // Focus back to the page, not lost with the button.
            requestAnimationFrame(() => document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true }));
          }}
          aria-label={t("quoteAlert.close", { name: who })}
          className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:size-11"
        >
          <X className="h-4 w-4" />
        </button>
      </article>
    </section>
  );
}
