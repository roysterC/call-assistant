"use client";

/**
 * A salon signing itself up (src/lib/signup.ts), step 1: an email and a
 * password, typed twice. A code is emailed, and the person is signed in to
 * the code screen (/confirm-email); the salon, and its 14-day free trial,
 * are made once the code is typed in, and onboarding asks the salon's name
 * and theirs first.
 *
 * The button is never greyed out: pressing it says what is missing, under
 * the field it is about, and goes there. A grey button that will not say why
 * was where people stopped.
 */

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { GoogleButton, googleError } from "@/components/auth/google-button";
import { AuthCard } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/auth/password-input";
import { useLanguage, useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";

type Field = "email" | "password" | "password2";
const FIELDS: Field[] = ["email", "password", "password2"];

/** Something, an @, a dot after it: the server checks properly. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Taller on a phone, where a thumb has to land on it. */
const FIELD = "h-10 phone:h-11";
/** A field while the form sends: read-only, and looks it. (Not on the button, which is "read-only" to CSS too.) */
const INPUT = `${FIELD} read-only:bg-muted read-only:text-muted-foreground`;
const ERROR = "text-[13px] font-medium text-destructive";
/** A link in running text, tall enough for a thumb on a phone. */
const TEXT_LINK = "inline-flex underline underline-offset-2 phone:min-h-11 phone:items-center";

export default function SignupPage() {
  const { t } = useT();
  const { lang } = useLanguage();
  const router = useRouter();
  const [values, setValues] = useState<Record<Field, string>>({ email: "", password: "", password2: "" });
  const [trap, setTrap] = useState("");
  const [busy, setBusy] = useState(false);
  // Under a field: what is wrong with it. Below the form: what is wrong with
  // the attempt (too many tries, our side, no connection). Kept as keys and
  // said at render, so switching language mid-form switches them too.
  const [errors, setErrors] = useState<Partial<Record<Field, MessageKey>>>({});
  const [taken, setTaken] = useState(false);
  const [formError, setFormError] = useState<MessageKey | null>(null);
  const formErrorRef = useRef<HTMLParagraphElement>(null);
  // Back from Google, refused (?google=): why.
  const [googleFail, setGoogleFail] = useState<MessageKey | null>(null);
  // Back from the code screen's "Change email": the address, to put right.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const back = q.get("email");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one read of the address bar after mount
    if (back) setValues((v) => ({ ...v, email: back }));
    setGoogleFail(googleError(q.get("google")));
  }, []);

  // Once it is on screen: focus the message, so the next Tab goes on from it.
  useEffect(() => {
    if (formError) formErrorRef.current?.focus();
  }, [formError]);

  function set(field: Field, value: string) {
    setValues((v) => ({ ...v, [field]: value }));
    // Typing in it answers the message: it goes.
    if (errors[field])
      setErrors((all) => {
        const rest = { ...all };
        delete rest[field];
        return rest;
      });
    if (field === "email") setTaken(false);
  }

  function check(): Partial<Record<Field, MessageKey>> {
    const found: Partial<Record<Field, MessageKey>> = {};
    if (!EMAIL.test(values.email.trim())) found.email = "signup.err.email";
    if (values.password.length < 8) found.password = "pw.short";
    else if (values.password2 !== values.password) found.password2 = "signup.err.match";
    return found;
  }

  /** Show what is wrong and go to the first field that needs it. */
  function show(found: Partial<Record<Field, MessageKey>>) {
    setErrors(found);
    const first = FIELDS.find((f) => found[f]);
    if (first) document.getElementById(first)?.focus();
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setFormError(null);
    setTaken(false);
    const found = check();
    if (Object.keys(found).length) return show(found);

    setBusy(true);
    const email = values.email.trim();
    let res: Response;
    let d: { code?: string; email?: string } = {};
    try {
      res = await fetch("/api/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: values.password, kk_hp: trap, language: lang }),
      });
      d = await res.json().catch(() => ({}));
    } catch {
      setBusy(false);
      setFormError("common.offline");
      return;
    }

    if (!res.ok) {
      setBusy(false);
      const field: Field | null =
        d.code === "email" || d.code === "taken" ? "email"
        : d.code === "weak" ? "password"
        : null;
      if (field) {
        setTaken(d.code === "taken");
        return show({ [field]: d.code === "weak" ? "pw.short" : (`signup.err.${d.code}` as MessageKey) });
      }
      setFormError(d.code === "tooMany" ? "signup.err.tooMany" : "signup.failed");
      return;
    }

    // The code is on its way: signed in, the code screen asks for it. If
    // signing in does not work, the login page says to sign in for it, with
    // the email filled in (signing in goes on to the code screen).
    let signedIn = false;
    try {
      const r = await signIn("credentials", { email: d.email ?? email, password: values.password, redirect: false });
      signedIn = !!r && !r.error;
    } catch {
      signedIn = false;
    }
    if (!signedIn) {
      router.replace(`/login?new=1&email=${encodeURIComponent(d.email ?? email)}`);
      return;
    }
    router.push("/confirm-email");
    router.refresh();
  }

  /** The aria pieces for a field: its error (and the password's hint) read with it. */
  function aria(field: Field, hint?: string) {
    const ids = [hint, errors[field] ? `${field}-error` : null].filter(Boolean).join(" ");
    return { "aria-invalid": errors[field] ? true : undefined, "aria-describedby": ids || undefined };
  }

  function message(field: Field) {
    if (!errors[field]) return null;
    const email = values.email.trim();
    return (
      <p id={`${field}-error`} className={ERROR}>
        {t(errors[field])}
        {/* Their own line, each a full-height target on a phone. */}
        {field === "email" && taken && (
          <span className="mt-0.5 flex flex-wrap gap-x-4">
            <Link href={`/login?email=${encodeURIComponent(email)}`} className={TEXT_LINK}>
              {t("signup.signIn")}
            </Link>
            <Link href={`/forgot-password?email=${encodeURIComponent(email)}`} className={TEXT_LINK}>
              {t("login.forgot")}
            </Link>
          </span>
        )}
      </p>
    );
  }

  return (
    <AuthCard
      panel="signup"
      title={t("signup.title")}
      intro={t("signup.intro")}
      corner={
        <Link
          href={EMAIL.test(values.email.trim()) ? `/login?email=${encodeURIComponent(values.email.trim())}` : "/login"}
          className="inline-flex h-11 items-center rounded-lg px-1 text-sm font-semibold text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t("signup.signIn")}
        </Link>
      }
    >
      {googleFail && (
        <p role="alert" className="mb-4 text-[13px] font-medium text-destructive">
          {t(googleFail)}
        </p>
      )}
      <GoogleButton from="signup" redirectTo="/onboarding" />
      {/* noValidate: the browser's own bubbles come in the browser's language, not the salon's. */}
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-3.5">
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-sm font-medium">{t("signup.email")}</label>
          <Input id="email" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={values.email} onChange={(e) => set("email", e.target.value)} autoComplete="username" autoFocus required readOnly={busy} className={INPUT} {...aria("email")} />
          {message("email")}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="password" className="text-sm font-medium">{t("signup.password")}</label>
          <PasswordInput
            id="password"
            value={values.password}
            onChange={(v) => set("password", v)}
            autoComplete="new-password"
            readOnly={busy}
            invalid={!!errors.password}
            describedBy={errors.password ? "password-error" : "password-hint"}
            className={INPUT}
          />
          {errors.password ? message("password") : <p id="password-hint" className="text-xs text-muted-foreground">{t("pw.hint")}</p>}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="password2" className="text-sm font-medium">{t("signup.password2")}</label>
          <PasswordInput
            id="password2"
            value={values.password2}
            onChange={(v) => set("password2", v)}
            autoComplete="new-password"
            readOnly={busy}
            invalid={!!errors.password2}
            describedBy={errors.password2 ? "password2-error" : undefined}
            className={INPUT}
          />
          {message("password2")}
        </div>
        <p className="text-xs text-muted-foreground">{t("signup.next")}</p>
        {/* Only bots fill this in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          {/* A name no browser or password manager fills in by itself. */}
          <input id="kk_hp" name="kk_hp" aria-label="kk" tabIndex={-1} autoComplete="new-password" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </div>

        {formError && (
          <p ref={formErrorRef} tabIndex={-1} role="alert" className={`${ERROR} outline-none`}>
            {t(formError)}
          </p>
        )}

        {/* aria-disabled rather than disabled while sending: focus stays on it. */}
        <Button type="submit" className={`w-full ${FIELD}`} aria-disabled={busy || undefined}>
          {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
          {busy ? t("signup.submitting") : t("signup.submit")}
        </Button>
        <p className="text-xs text-muted-foreground">
          {t("signup.terms")}{" "}
          <Link href="/terms-of-service" className="underline underline-offset-2 hover:text-foreground">{t("signup.termsLink")}</Link>{" "}
          {t("signup.and")}{" "}
          <Link href="/privacy-policy" className="underline underline-offset-2 hover:text-foreground">{t("signup.privacyLink")}</Link>.
        </p>
        {/* Staff do not sign up: their owner invites them. ("Sign in" is in the top row.) */}
        <p className="border-t border-border pt-3 text-xs text-muted-foreground">{t("login.noAccount")}</p>
      </form>
    </AuthCard>
  );
}
