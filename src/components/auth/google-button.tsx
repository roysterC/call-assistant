"use client";

/**
 * "Continue with Google" on the sign-up, sign-in and invitation pages, with
 * "or" under it. Shown only when Google is set up (/api/auth/providers lists
 * it), so without its keys the pages look as they did.
 *
 * Before going to Google it leaves a short-lived cookie saying where the
 * person started, which src/lib/google-sign-in.ts reads when they are back:
 * that decides whether a new salon may be made, or which invitation to use.
 */

import { useEffect, useState } from "react";
import { getProviders, signIn } from "next-auth/react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";
import { GOOGLE_INTENT_COOKIE, type GoogleFail, type GoogleIntent } from "@/lib/google-intent";

let known: Promise<boolean> | null = null;
function googleOffered(): Promise<boolean> {
  known ??= getProviders()
    .then((p) => Boolean(p?.google))
    .catch(() => false);
  return known;
}

/** What a refusal (?google= on the page Google sent them back to) says. */
export const GOOGLE_ERRORS: Record<GoogleFail, MessageKey> = {
  unverified: "google.err.unverified",
  noAccount: "google.err.noAccount",
  inviteEmail: "google.err.inviteEmail",
  invite: "google.err.invite",
  cantSignIn: "google.err.cantSignIn",
};

export function googleError(code: string | null): MessageKey | null {
  return code && code in GOOGLE_ERRORS ? GOOGLE_ERRORS[code as GoogleFail] : null;
}

export function GoogleButton({
  from,
  invite,
  redirectTo,
  label = "google.continue",
  hint,
}: {
  from: GoogleIntent["from"];
  invite?: string;
  /** Where to go once signed in. */
  redirectTo: string;
  label?: MessageKey;
  /** Said under the button (the invitation's: which account to use). */
  hint?: string;
}) {
  const { t, lang } = useT();
  const [offered, setOffered] = useState(false);
  const [going, setGoing] = useState(false);

  useEffect(() => {
    let live = true;
    void googleOffered().then((yes) => live && setOffered(yes));
    return () => {
      live = false;
    };
  }, []);

  if (!offered) return null;

  async function go() {
    if (going) return;
    setGoing(true);
    const intent: GoogleIntent = { from, invite, language: lang };
    const secure = window.location.protocol === "https:" ? "; secure" : "";
    document.cookie = `${GOOGLE_INTENT_COOKIE}=${encodeURIComponent(JSON.stringify(intent))}; path=/; max-age=600; samesite=lax${secure}`;
    try {
      await signIn("google", { redirectTo });
    } catch {
      setGoing(false);
    }
  }

  return (
    <div className="mb-6">
      <Button type="button" variant="outline" onClick={() => void go()} aria-busy={going || undefined} className="h-10 w-full gap-2.5 phone:h-11">
        {going ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : <GoogleMark />}
        {t(label)}
      </Button>
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
      <div className="mt-6 flex items-center gap-3 text-xs text-muted-foreground" aria-hidden>
        <span className="h-px flex-1 bg-border" />
        {t("google.or")}
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}

/** Google's "G", in its own colours, as its sign-in buttons are to show it. */
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
