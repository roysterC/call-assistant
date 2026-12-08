"use client";

/**
 * A salon signing itself up (src/lib/signup.ts): the salon's name, and the
 * owner's name, email and password. The 14-day free trial starts at once,
 * with no card; the owner is signed straight in and taken through setting
 * the salon up (onboarding).
 *
 * The button is never greyed out: pressing it says what is missing, under
 * the field it is about, and goes there. A grey button that will not say why
 * was where people stopped.
 */

import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { signIn } from "next-auth/react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthCard } from "@/components/auth/auth-card";
import { PasswordInput } from "@/components/auth/password-input";
import { useLanguage, useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";

type Field = "salon" | "name" | "email" | "password";
const FIELDS: Field[] = ["salon", "name", "email", "password"];

/** Something, an @, a dot after it: the server checks properly. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Taller on a phone, where a thumb has to land on it. */
const FIELD = "h-10 phone:h-11";
const ERROR = "text-[13px] font-medium text-destructive";

export default function SignupPage() {
  const { t } = useT();
  const { lang } = useLanguage();
  const router = useRouter();
  const [values, setValues] = useState<Record<Field, string>>({ salon: "", name: "", email: "", password: "" });
  const [trap, setTrap] = useState("");
  const [busy, setBusy] = useState(false);
  // Under a field: what is wrong with it. Below the form: what is wrong with
  // the attempt (too many tries, our side, no connection).
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [taken, setTaken] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const formErrorRef = useRef<HTMLParagraphElement>(null);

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

  function check(): Partial<Record<Field, string>> {
    const found: Partial<Record<Field, string>> = {};
    if (!values.salon.trim()) found.salon = t("signup.err.salon");
    if (!values.name.trim()) found.name = t("signup.err.name");
    if (!EMAIL.test(values.email.trim())) found.email = t("signup.err.email");
    if (values.password.length < 8) found.password = t("pw.short");
    return found;
  }

  /** Show what is wrong and go to the first field that needs it. */
  function show(found: Partial<Record<Field, string>>) {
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
        body: JSON.stringify({ ...values, email, kk_hp: trap, language: lang }),
      });
      d = await res.json().catch(() => ({}));
    } catch {
      setBusy(false);
      setFormError(t("common.offline"));
      formErrorRef.current?.focus();
      return;
    }

    if (!res.ok) {
      setBusy(false);
      const field: Field | null =
        d.code === "salon" || d.code === "name" ? d.code
        : d.code === "email" || d.code === "taken" ? "email"
        : d.code === "weak" ? "password"
        : null;
      if (field) {
        setTaken(d.code === "taken");
        return show({ [field]: d.code === "weak" ? t("pw.short") : t(`signup.err.${d.code}` as MessageKey) });
      }
      setFormError(d.code === "tooMany" ? t("signup.err.tooMany") : t("signup.failed"));
      formErrorRef.current?.focus();
      return;
    }

    // The salon exists now, whatever happens next: never say it failed. If
    // signing in does not work, the login page says it is set up, with the
    // email filled in.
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
    router.push("/start");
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
        {errors[field]}
        {field === "email" && taken && (
          <>
            {" "}
            <Link href={`/login?email=${encodeURIComponent(email)}`} className="underline underline-offset-2">
              {t("signup.signIn")}
            </Link>
            <span aria-hidden> · </span>
            <Link href={`/forgot-password?email=${encodeURIComponent(email)}`} className="underline underline-offset-2">
              {t("login.forgot")}
            </Link>
          </>
        )}
      </p>
    );
  }

  return (
    <AuthCard panel title={t("signup.title")} intro={t("signup.intro")}>
      {/* noValidate: the browser's own bubbles come in the browser's language, not the salon's. */}
      <form onSubmit={submit} noValidate aria-busy={busy} className="space-y-5">
        <div className="space-y-1.5">
          <label htmlFor="salon" className="text-sm font-medium">{t("signup.salon")}</label>
          <Input id="salon" value={values.salon} onChange={(e) => set("salon", e.target.value)} autoComplete="organization" maxLength={80} autoFocus required readOnly={busy} className={FIELD} {...aria("salon")} />
          {message("salon")}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="name" className="text-sm font-medium">{t("signup.name")}</label>
          <Input id="name" value={values.name} onChange={(e) => set("name", e.target.value)} autoComplete="name" required readOnly={busy} className={FIELD} {...aria("name")} />
          {message("name")}
        </div>
        <div className="space-y-1.5">
          <label htmlFor="email" className="text-sm font-medium">{t("signup.email")}</label>
          <Input id="email" type="email" inputMode="email" autoCapitalize="none" spellCheck={false} value={values.email} onChange={(e) => set("email", e.target.value)} autoComplete="username" required readOnly={busy} className={FIELD} {...aria("email")} />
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
            className={FIELD}
          />
          {errors.password ? message("password") : <p id="password-hint" className="text-xs text-muted-foreground">{t("pw.hint")}</p>}
        </div>
        {/* Only bots fill this in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          {/* A name no browser or password manager fills in by itself. */}
          <input id="kk_hp" name="kk_hp" aria-label="kk" tabIndex={-1} autoComplete="new-password" value={trap} onChange={(e) => setTrap(e.target.value)} />
        </div>

        {formError && (
          <p ref={formErrorRef} tabIndex={-1} role="alert" className={`${ERROR} outline-none`}>
            {formError}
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
        <div className="space-y-1.5 border-t border-border pt-5">
          <p className="text-sm text-muted-foreground">
            {t("signup.haveLogin")}{" "}
            <Link href="/login" className="inline-flex font-medium text-foreground underline underline-offset-2 phone:min-h-11 phone:items-center">
              {t("signup.signIn")}
            </Link>
          </p>
          {/* Staff do not sign up: their owner invites them. */}
          <p className="text-xs text-muted-foreground">{t("login.noAccount")}</p>
        </div>
      </form>
    </AuthCard>
  );
}
