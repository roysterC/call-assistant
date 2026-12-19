"use client";

/**
 * A salon signing itself up, step 2 (src/lib/signup.ts): the 6-digit code
 * from the email. Signed in, but nothing else opens until it is typed in
 * (requireTenant sends every other page here). Right, and the salon is made
 * and its trial starts: the session is read again, so it knows the salon,
 * and onboarding takes over. "Change email" takes this login away and goes
 * back to sign-up with the address filled in, to put right.
 *
 * One field, not six boxes: a pasted code, a phone's "from Messages" offer
 * and a password manager all fill one field, and a screen reader reads it
 * as one thing.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthCard } from "@/components/auth/auth-card";
import { useT } from "@/components/providers/language-provider";
import { CODE_LENGTH, CODE_MINUTES, RESEND_AFTER_SECONDS } from "@/lib/signup-limits";
import type { MessageKey } from "@/lib/i18n";

const FIELD = "h-10 phone:h-11";
const ERROR = "text-[13px] font-medium text-destructive";
const LINK =
  "inline-flex font-semibold underline underline-offset-2 phone:min-h-11 phone:items-center disabled:no-underline disabled:text-muted-foreground disabled:font-medium";

type Said = { key: MessageKey; left?: number } | null;

export default function ConfirmEmailPage() {
  const { t } = useT();
  const router = useRouter();
  const { update } = useSession();
  const [email, setEmail] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Said>(null);
  const [note, setNote] = useState<MessageKey | null>(null);
  // Seconds until "Send again" works.
  const [wait, setWait] = useState(0);
  const field = useRef<HTMLInputElement>(null);

  // Once: update() changes the session, which renders this page again.
  const going = useRef(false);
  const updateRef = useRef(update);
  useEffect(() => {
    updateRef.current = update;
  }, [update]);
  const onward = useCallback(async () => {
    if (going.current) return;
    going.current = true;
    // The session learns the salon now made, then onboarding. (Given
    // something to send, or update() only reads the cookie again; what is
    // sent is ignored: auth.ts reads the database.) A full load, so every
    // part of the app starts from the new session.
    await updateRef.current({ refresh: true }).catch(() => {});
    window.location.replace("/onboarding");
  }, []);

  useEffect(() => {
    let live = true;
    fetch("/api/signup/code")
      .then((r) => {
        if (r.status === 401) router.replace("/login?callbackUrl=%2Fconfirm-email");
        return r.ok ? r.json() : null;
      })
      .then((d) => {
        if (!live || !d) return;
        if (d.confirmed) return void onward();
        setEmail(d.email);
        setWait(d.resendIn ?? 0);
      })
      .catch(() => live && setError({ key: "common.offline" }));
    return () => {
      live = false;
    };
  }, [router, onward]);

  // The countdown on "Send again".
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  async function confirm(value: string) {
    if (busy) return;
    const digits = value.replace(/\D/g, "");
    if (digits.length !== CODE_LENGTH) {
      setError({ key: "confirm.err.short" });
      field.current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    let res: Response;
    let d: { code?: string; left?: number } = {};
    try {
      res = await fetch("/api/signup/code", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: digits }),
      });
      d = await res.json().catch(() => ({}));
    } catch {
      setBusy(false);
      setError({ key: "common.offline" });
      return;
    }
    if (res.ok || d.code === "done") return onward();
    setBusy(false);
    setError(
      d.code === "wrong" ? { key: "confirm.err.wrong", left: d.left ?? 1 }
      : d.code === "gone" ? { key: "confirm.err.gone" }
      : d.code === "tooMany" ? { key: "signup.err.tooMany" }
      : { key: "confirm.err.failed" }
    );
    // A wrong code is cleared, ready for the right one; an expired one too.
    setCode("");
    field.current?.focus();
  }

  async function resend() {
    if (busy || wait > 0) return;
    setError(null);
    setNote(null);
    try {
      const res = await fetch("/api/signup/code", { method: "POST" });
      const d = (await res.json().catch(() => ({}))) as { code?: string; left?: number };
      if (res.ok) {
        setNote("confirm.sent");
        setWait(RESEND_AFTER_SECONDS);
        setCode("");
        field.current?.focus();
      } else if (d.code === "done") onward();
      else if (d.code === "wait") setWait(d.left ?? RESEND_AFTER_SECONDS);
      else setError({ key: d.code === "tooMany" ? "confirm.err.tooMany" : "confirm.err.send" });
    } catch {
      setError({ key: "common.offline" });
    }
  }

  async function changeEmail() {
    if (busy) return;
    setBusy(true);
    await fetch("/api/signup/code", { method: "DELETE" }).catch(() => {});
    await signOut({ redirect: false }).catch(() => {});
    window.location.href = `/signup${email ? `?email=${encodeURIComponent(email)}` : ""}`;
  }

  function typed(raw: string) {
    // Digits only, however it arrived ("418 207", "418-207").
    const digits = raw.replace(/\D/g, "").slice(0, CODE_LENGTH);
    setCode(digits);
    if (error) setError(null);
    // The sixth digit sends it: nothing more to press.
    if (digits.length === CODE_LENGTH) void confirm(digits);
  }

  const timer = `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`;

  return (
    <AuthCard
      title={t("confirm.title")}
      intro={email ? t("confirm.intro", { email }) : "\u00a0"}
    >
      <form
        noValidate
        aria-busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void confirm(code);
        }}
        className="space-y-3.5"
      >
        <div className="space-y-1.5">
          <label htmlFor="code" className="text-sm font-medium">{t("confirm.code")}</label>
          <Input
            ref={field}
            id="code"
            value={code}
            onChange={(e) => typed(e.target.value)}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={CODE_LENGTH + 2}
            autoFocus
            readOnly={busy}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "code-error" : "code-hint"}
            className={`${FIELD} h-12 text-center font-mono text-2xl tracking-[0.5em] read-only:bg-muted phone:h-12`}
          />
          {error ? (
            <p id="code-error" role="alert" className={ERROR}>
              {t(error.key, error.left !== undefined ? { left: error.left } : undefined)}
            </p>
          ) : (
            <p id="code-hint" className="text-xs text-muted-foreground">{t("confirm.hint", { minutes: CODE_MINUTES })}</p>
          )}
          {note && !error && (
            <p role="status" className="text-xs font-medium text-primary">{t(note)}</p>
          )}
        </div>

        <Button type="submit" className={`w-full ${FIELD}`} aria-disabled={busy || undefined}>
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
          {busy ? t("confirm.submitting") : t("confirm.submit")}
        </Button>

        <div className="space-y-1 border-t border-border pt-3 text-sm">
          <p className="flex flex-wrap items-center gap-x-1.5">
            <span className="text-muted-foreground">{t("confirm.noEmail")}</span>
            <button type="button" onClick={resend} disabled={wait > 0} className={LINK}>
              {wait > 0 ? t("confirm.resendIn", { time: timer }) : t("confirm.resend")}
            </button>
          </p>
          <p className="flex flex-wrap items-center gap-x-1.5">
            <span className="text-muted-foreground">{t("confirm.wrongAddress")}</span>
            <button type="button" onClick={changeEmail} className={LINK}>
              {t("confirm.change")}
            </button>
          </p>
        </div>
        <p className="text-xs text-muted-foreground">{t("confirm.note")}</p>
      </form>
    </AuthCard>
  );
}
