import type { Metadata } from "next";
import "../globals.css";
import { appFonts } from "../fonts";
import { IntlOnly } from "@/components/providers/intl-only";
import { messagesFor } from "@/lib/i18n/load";
import { staffWords, withStaffWords } from "@/lib/staff-word";

/**
 * The root layout of salons' public pages (src/app/(salon)): a salon's
 * website and its online booking, on every address they are served at
 * (src/lib/booking-host.ts).
 *
 * Separate from the CRM's (src/app/(crm)/layout.tsx) so that these pages can
 * be cached and served to anyone: it reads no cookie and no request header,
 * and so holds nothing that belongs to one visitor. The CRM's layout reads
 * the signed-in person's language, clock and session, which would make every
 * page under it rendered per request. Keep it that way: a cookies() or
 * headers() call here turns every cached salon page back into a dynamic one
 * (and the build's route list shows it, ƒ in place of ●).
 *
 * The public pages are English, with no sign-in, but share parts (a dialog's
 * close button) that ask for a phrase.
 */
export const metadata: Metadata = { title: "Kikai" };

export default function SalonRootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={appFonts}>
      <body className="h-full bg-white text-stone-900 overflow-hidden">
        <IntlOnly messages={withStaffWords(messagesFor("en"), staffWords(null, "en"))}>{children}</IntlOnly>
      </body>
    </html>
  );
}
