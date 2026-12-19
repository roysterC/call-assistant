"use client";

import Link from "next/link";
import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CircleCheck, LogIn } from "lucide-react";
import { AuthCard } from "@/components/auth/auth-card";
import { GoogleButton, googleError } from "@/components/auth/google-button";
import { safeCallbackUrl } from "@/lib/safe-redirect";
import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";

/**
 * NextAuth puts a code in ?error=. "Something went wrong" for SessionRequired
 * tells someone whose session simply expired that the product is broken.
 */
const ERROR_MESSAGES: Record<string, MessageKey> = {
  CredentialsSignin: "login.errorCredentials",
  SessionRequired: "login.errorExpired",
  AccessDenied: "login.errorDenied",
};

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = safeCallbackUrl(searchParams.get("callbackUrl"));
  const urlError = searchParams.get("error");
  // Back from Google, refused (src/lib/google-sign-in.ts).
  const googleFail = googleError(searchParams.get("google"));
  // The site's root is this page even when signed in, so someone already
  // signed in can carry on without typing their password again.
  const { data: session, status } = useSession();
  const signedInAs =
    status === "authenticated" ? session.user?.name || session.user?.email : null;

  // From sign-up ("that email already has a login", or a new salon whose
  // sign-in on the way did not work): the email is filled in.
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const justMade = searchParams.get("new") === "1";
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  // A key, said at render: switching language switches it too.
  const [error, setError] = useState<MessageKey | null>(null);
  const { t } = useT();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (loading) return;
    // Said here, in the salon's language, not by the browser in its own.
    if (!email.trim() || !password) {
      setError("login.errorMissing");
      document.getElementById(email.trim() ? "password" : "email")?.focus();
      return;
    }
    setLoading(true);
    setError(null);

    // A dropped connection throws: say so, rather than "Signing in…" for ever.
    let res: Awaited<ReturnType<typeof signIn>> | null = null;
    try {
      res = await signIn("credentials", {
        email: email.trim(),
        password,
        redirect: false,
      });
    } catch {
      setError("common.offline");
      setLoading(false);
      return;
    }

    if (!res || res.error) {
      setError(res?.code === "too_many_attempts" ? "login.errorTooMany" : res ? "login.errorCredentials" : "common.offline");
      setLoading(false);
      return;
    }

    // Replaced, not pushed: a back swipe from the diary should not land on
    // the sign-in form again.
    router.replace(callbackUrl);
    router.refresh();
  }

  const message = error
    ? t(error)
    : googleFail
      ? t(googleFail)
      : urlError
        ? t(ERROR_MESSAGES[urlError] ?? "login.errorGeneric")
        : null;

  return (
    // Someone whose salon was made a moment ago is not "back".
    <AuthCard panel="login" title={t(justMade ? "login.readyTitle" : "login.welcome")} intro={t("login.subtitle")}>
      {/* Straight from sign-up, when signing in on the way did not work: the
          salon is made, so say so rather than leave them wondering. */}
      {justMade && !message && (
        <p role="status" className="mb-5 flex items-start gap-2.5 rounded-xl border border-tea-green-400 bg-tea-green-800 px-3.5 py-2.5 text-sm font-medium">
          <CircleCheck className="mt-px h-4 w-4 shrink-0 text-primary" aria-hidden />
          {t("login.newSalon")}
        </p>
      )}
      {signedInAs && (
        <div className="mb-6 rounded-lg border bg-card p-3 text-sm">
          <p className="text-muted-foreground">{t("login.signedInAs", { name: signedInAs })}</p>
          <Button
            type="button"
            variant="outline"
            className="mt-2 w-full phone:h-11"
            onClick={() => router.replace(callbackUrl)}
          >
            {t("login.continueAs", { name: signedInAs })}
          </Button>
        </div>
      )}
      <GoogleButton from="login" redirectTo={callbackUrl} />
      <form onSubmit={handleSubmit} noValidate aria-busy={loading} className="space-y-4">
        {/*
          htmlFor/id and autoComplete. The labels were unassociated, so
          tapping one did nothing — on a phone that is a real miss — and
          without autoComplete a password manager has to guess at the
          fields, which on a two-field form it often gets wrong.
        */}
        <div>
          <label htmlFor="email" className="text-sm font-medium">
            {t("login.email")}
          </label>
          <Input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.co.uk"
            required
            autoFocus={!email}
            readOnly={loading}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? "login-error" : undefined}
            className="mt-1.5 h-10 phone:h-11 read-only:bg-muted read-only:text-muted-foreground"
          />
        </div>

        <div>
          <div className="flex items-baseline justify-between gap-3">
            <label htmlFor="password" className="text-sm font-medium">
              {t("login.password")}
            </label>
            <Link
              href={email.trim() ? `/forgot-password?email=${encodeURIComponent(email.trim())}` : "/forgot-password"}
              className="inline-flex text-xs font-medium text-muted-foreground underline-offset-2 hover:text-foreground hover:underline phone:min-h-11 phone:items-center"
            >
              {t("login.forgot")}
            </Link>
          </div>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoFocus={!!email}
            readOnly={loading}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? "login-error" : undefined}
            className="mt-1.5 h-10 phone:h-11 read-only:bg-muted read-only:text-muted-foreground"
          />
        </div>

        {/*
          role="alert" so the failure is announced. It was a plain <p>:
          a screen-reader user pressed Sign in, heard nothing, and had no
          way to know the attempt had been rejected.
        */}
        {message && (
          <p id="login-error" role="alert" className="text-[13px] font-medium text-destructive">
            {message}
          </p>
        )}

        {/* aria-disabled rather than disabled while signing in: focus stays on it. */}
        <Button type="submit" aria-disabled={loading || undefined} className="h-10 w-full phone:h-11">
          <LogIn className="mr-2 h-4 w-4" aria-hidden />
          {loading ? t("login.signingIn") : t("login.signIn")}
        </Button>
      </form>

      {/* A salon signs itself up (src/app/(crm)/signup); staff are invited by their owner. */}
      <div className="mt-8 space-y-1.5 border-t border-border pt-5">
        <p className="text-sm text-muted-foreground">
          {t("signup.newHere")}{" "}
          <Link href="/signup" className="inline-flex font-medium text-foreground underline underline-offset-2 phone:min-h-11 phone:items-center">
            {t("signup.start")}
          </Link>
        </p>
        <p className="text-xs text-muted-foreground">{t("login.noAccount")}</p>
      </div>
      {/* The public legal pages. Meta's app review and callers reach them
          by address; this is the one place in the app that links them. */}
      <nav aria-label={t("login.legal")} className="mt-6 flex flex-wrap gap-3 text-xs text-muted-foreground">
        <Link href="/privacy-policy" className="hover:text-foreground hover:underline">
          {t("login.privacy")}
        </Link>
        <span aria-hidden>&middot;</span>
        <Link href="/terms-of-service" className="hover:text-foreground hover:underline">
          {t("login.terms")}
        </Link>
        <span aria-hidden>&middot;</span>
        <Link href="/data-deletion" className="hover:text-foreground hover:underline">
          {t("login.dataDeletion")}
        </Link>
      </nav>
    </AuthCard>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
