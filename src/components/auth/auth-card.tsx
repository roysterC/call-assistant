"use client";

/**
 * The frame for the pages someone sees before or without signing in:
 * signing in, joining, forgot password, reset password, confirm email. The
 * brand, the language flags, a heading, and one thing to do. `panel`: what
 * Kikai is, beside the form on a laptop (login and sign-up, each its own lines).
 *
 * The column starts a fixed way down rather than in the middle, so a message
 * appearing under a field does not shift the whole form.
 */

import { BrandMark } from "@/components/dashboard/sidebar";
import { LanguageFlags } from "@/components/i18n/language-flags";
import { BrandPanel } from "@/components/auth/brand-panel";
import { cn } from "@/lib/utils";

export function AuthCard({
  title,
  intro,
  panel,
  corner,
  children,
}: {
  title?: string;
  intro?: React.ReactNode;
  /** What Kikai is, beside the form on a laptop: login's lines or sign-up's. */
  panel?: "login" | "signup";
  /** Beside the flags in the top row (sign-up's "Sign in"), so it is in sight on a small phone. */
  corner?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const column = (
    <main className="relative flex min-h-dvh justify-center bg-background px-6 pb-6 pt-4 sm:px-10 sm:pt-[max(3rem,10vh)]">
      <div className="w-full max-w-sm">
        {/* The flags share the logo's row rather than a strip of their own, so
            a phone shows the whole form. The panel carries the logo when it
            shows. The word beside the mark names it: no alt, or "Kikai" is
            read twice. */}
        <div className="mb-5 flex items-center gap-3">
          <span className={cn("flex items-center gap-3", panel && "lg:invisible")}>
            <BrandMark size="lg" alt="" />
            <span className="font-heading text-xl font-semibold">Kikai</span>
          </span>
          <LanguageFlags className="ml-auto" />
          {corner}
        </div>
        {title && <h1 className="font-heading text-[22px] font-semibold leading-tight sm:text-2xl">{title}</h1>}
        {intro && <div className="mt-1.5 text-sm text-muted-foreground">{intro}</div>}
        {children && <div className={title || intro ? "mt-4" : undefined}>{children}</div>}
      </div>
    </main>
  );

  if (!panel) return column;
  return (
    <div className="grid min-h-dvh bg-background lg:grid-cols-[1fr_minmax(0,560px)]">
      {column}
      <BrandPanel variant={panel} />
    </div>
  );
}
