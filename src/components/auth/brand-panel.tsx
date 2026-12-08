"use client";

import { CalendarDays, PhoneCall, Receipt } from "lucide-react";
import { useT } from "@/components/providers/language-provider";

/**
 * What the product is, beside the form on a laptop or larger: on login for
 * someone coming back, and on sign-up for someone deciding. Hidden on
 * smaller screens, where the form is the whole point.
 */
export function BrandPanel() {
  const { t } = useT();
  return (
    <aside className="relative hidden flex-col justify-between overflow-hidden bg-tea-green-100 p-12 text-cornsilk-500 lg:flex">
      <div
        aria-hidden
        className="pointer-events-none absolute -right-32 -top-32 h-[28rem] w-[28rem] rounded-full bg-tea-green-200/40 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-40 -left-24 h-[26rem] w-[26rem] rounded-full bg-light-bronze-300/25 blur-3xl"
      />
      <div className="relative">
        {/* eslint-disable-next-line @next/next/no-img-element -- a fixed SVG; nothing for next/image to optimise */}
        <img src="/brand/kikai-logo-on-dark.svg" alt="Kikai" width={470} height={144} className="h-9 w-auto" />
      </div>
      <div className="relative max-w-md">
        <h2 className="font-heading text-4xl font-semibold leading-[1.15]">{t("login.panelHeadline")}</h2>
        <ul className="mt-10 space-y-5 text-tea-green-700">
          {[
            { icon: CalendarDays, text: t("login.panelDiary") },
            { icon: PhoneCall, text: t("login.panelCalls") },
            { icon: Receipt, text: t("login.panelTakings") },
          ].map(({ icon: Icon, text }) => (
            <li key={text} className="flex items-center gap-3.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-tea-green-200 text-cornsilk-500">
                <Icon className="h-[18px] w-[18px]" aria-hidden />
              </span>
              <span className="text-[0.95rem]">{text}</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="relative text-xs text-tea-green-400">© Kikai</p>
    </aside>
  );
}
