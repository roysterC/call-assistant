"use client";

import Link from "next/link";
import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn, useSession } from "next-auth/react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { LogIn } from "lucide-react";
import { AuthCard } from "@/components/auth/auth-card";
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
  const [error, setError] = useState<string | null>(null);
  const { t } = useT();

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) return;
    setLoading(true);
    setError(null);

    const res = await signIn("credentials", {
      email: email.trim(),
      password,
      redirect: false,
    });

    if (res?.error) {
      setError(
        res.code === "too_many_attempts" ? t("login.errorTooMany") : t("login.errorCredentials")
      );
      setLoading(false);
      return;
    }

    // Replaced, not pushed: a back swipe from the diary should not land on
    // the sign-in form again.
    router.replace(callbackUrl);
    router.refresh();
  }

  const message =
    error ||
    (urlError
      ? t(ERROR_MESSAGES[urlError] ?? "login.errorGeneric")
      : null);

  return (
    <AuthCard panel title={t("login.welcome")} intro={t("login.subtitle")}>
      {/* Straight from sign-up, when signing in on the way did not work: the
          salon is made, so say so rather than leave them wondering. */}
      {justMade && !message && (
        <p role="status" className="mb-5 rounded-xl border border-tea-green-600 bg-tea-green-900 px-3.5 py-2.5 text-sm font-medium">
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
      <form onSubmit={handleSubmit} className="space-y-4">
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
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.co.uk"
            required
            autoFocus={!email}
            disabled={loading}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? "login-error" : undefined}
            className="mt-1.5 h-10 phone:h-11"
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
            disabled={loading}
            aria-invalid={message ? true : undefined}
            aria-describedby={message ? "login-error" : undefined}
            className="mt-1.5 h-10 phone:h-11"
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

        <Button type="submit" disabled={loading} className="h-10 w-full phone:h-11">
          <LogIn className="mr-2 h-4 w-4" aria-hidden />
          {loading ? t("login.signingIn") : t("login.signIn")}
        </Button>
      </form>

      {/* A salon signs itself up (src/app/signup); staff are invited by their owner. */}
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
