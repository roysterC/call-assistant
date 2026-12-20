"use client";

/**
 * The salon's page inside Settings' preview (src/app/(salon)/site-preview):
 * the page as saved, with what the owner has typed but not saved laid over
 * it. Settings sends that in a message (sendPreviewDraft below) each time it
 * changes; this page says when it is ready for one. Only this site's own
 * pages are listened to.
 *
 * Nothing on it can be followed: it is a picture of the page, not a way to
 * book from Settings.
 */

import { useEffect, useMemo, useState } from "react";
import { SalonSite } from "./salon-site";
import type { PublicSalon } from "@/lib/online-booking";
import {
  DEFAULT_BRAND_COLOR,
  SITE_ABOUT_MAX,
  SITE_ADDRESS_MAX,
  SITE_HEADLINE_MAX,
  parseBrandColor,
  parseSiteText,
} from "@/lib/online-booking/catalogue";

const MESSAGE = "kikai-site-preview";

/** What Settings has that the saved page may not. */
export interface PreviewDraft {
  name: string;
  phone: string;
  headline: string;
  about: string;
  address: string;
  brandColor: string | null;
  /** Online booking switched on: Book buttons, or Call. */
  booking: boolean;
  /** Clients pick who does it. */
  stylistChoice: boolean;
}

/** From Settings: send the draft to the preview in `frame`. */
export function sendPreviewDraft(frame: HTMLIFrameElement | null, draft: PreviewDraft) {
  frame?.contentWindow?.postMessage({ type: MESSAGE, draft }, window.location.origin);
}

/** In Settings: call back when the preview is ready for a draft (again after each reload). */
export function onPreviewReady(fn: () => void): () => void {
  const listener = (e: MessageEvent) => {
    if (e.origin === window.location.origin && e.data?.type === `${MESSAGE}-ready`) fn();
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

export function SitePreview({ salon, takesBookings }: { salon: PublicSalon; takesBookings: boolean }) {
  const [draft, setDraft] = useState<PreviewDraft | null>(null);

  useEffect(() => {
    const listener = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.data?.type !== MESSAGE || !e.data.draft) return;
      setDraft(e.data.draft as PreviewDraft);
    };
    window.addEventListener("message", listener);
    window.parent?.postMessage({ type: `${MESSAGE}-ready` }, window.location.origin);
    // A picture of the page: no link, button or form does anything.
    const stop = (e: Event) => {
      const el = e.target as Element | null;
      if (el?.closest?.("a, button, form, [role=button]")) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    document.addEventListener("click", stop, true);
    document.addEventListener("submit", stop, true);
    return () => {
      window.removeEventListener("message", listener);
      document.removeEventListener("click", stop, true);
      document.removeEventListener("submit", stop, true);
    };
  }, []);

  const shown = useMemo<PublicSalon>(() => {
    if (!draft) return salon;
    return {
      ...salon,
      name: draft.name.trim() || salon.name,
      phone: draft.phone.trim() || null,
      headline: parseSiteText(draft.headline, SITE_HEADLINE_MAX),
      about: parseSiteText(draft.about, SITE_ABOUT_MAX),
      address: parseSiteText(draft.address, SITE_ADDRESS_MAX),
      brandColor: parseBrandColor(draft.brandColor) ?? DEFAULT_BRAND_COLOR,
      stylistChoice: draft.stylistChoice,
      stylists: draft.stylistChoice ? salon.stylists : [],
    };
  }, [salon, draft]);

  return <SalonSite salon={shown} takesBookings={takesBookings && (draft?.booking ?? true)} bookPath="/" messageUs={null} />;
}
