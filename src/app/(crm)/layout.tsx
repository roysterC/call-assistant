import type { Metadata, Viewport } from "next";
import "../globals.css";
import { appFonts } from "../fonts";
import { MainWrapper } from "@/components/dashboard/main-wrapper";
import { SessionProvider } from "@/components/providers/session-provider";
import { MeProvider } from "@/components/providers/me-provider";
import { DialogsProvider } from "@/components/providers/dialogs-provider";
import { LanguageProvider } from "@/components/providers/language-provider";
import { IntlOnly } from "@/components/providers/intl-only";
import { MotionProvider } from "@/components/providers/motion-provider";
import { cookies, headers } from "next/headers";
import { requestHostname, servesOnlySalonPages } from "@/lib/booking-host";
import { CLOCK_COOKIE, DEFAULT_LANG, LANG_COOKIE, isClock, isLang } from "@/lib/i18n";
import { messagesFor } from "@/lib/i18n/load";
import { readStaffCookie, STAFF_COOKIE, staffWords, withStaffWords } from "@/lib/staff-word";
import { PSEUDO, pseudoMessages } from "@/lib/i18n/pseudo";

export const metadata: Metadata = {
  title: "Kikai",
  description: "The salon's diary, clients, chats and AI receptionist, in one place.",
  // iPhones ignore most of the web manifest: without these, "Add to Home
  // Screen" makes a bookmark that opens in Safari with its address bar.
  appleWebApp: {
    capable: true,
    title: "Diary",
    // Solid rather than translucent, so nothing slides under the clock and
    // no page needs to pad itself for the notch. "default" is the light bar.
    statusBarStyle: "default",
  },
};

export const viewport: Viewport = {
  // The colour of the phone's own bars around the app, matched to the page.
  themeColor: "#2d331a",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // The language this person chose (src/lib/i18n), so the page is rendered
  // in it from the start.
  const jar = await cookies();
  const chosen = jar.get(LANG_COOKIE)?.value;
  const lang = isLang(chosen) ? chosen : DEFAULT_LANG;
  // The accented-English test language, while developing only (pseudo.ts).
  const messages =
    chosen === PSEUDO && process.env.NODE_ENV !== "production" ? pseudoMessages(messagesFor("en")) : messagesFor(lang);
  // And their clock, 12- or 24-hour, likewise.
  const chosenClock = jar.get(CLOCK_COOKIE)?.value;
  const clock = isClock(chosenClock) ? chosenClock : null;
  // And what the salon calls its team, as this device last knew it.
  const staff = readStaffCookie(jar.get(STAFF_COOKIE)?.value);
  const fonts = appFonts;

  // The booking address and salons' own addresses (src/lib/booking-host.ts)
  // serve only salons' public pages, under paths the CRM's own chrome does
  // not recognise. They need none of the CRM around them: no sign-in session,
  // no sidebar, no assistant, no booking pop-ups. The salon pages themselves
  // have a root layout of their own, (salon)/layout.tsx; what reaches this
  // one on those addresses is the booking embed (/embed/book/<slug>).
  if (servesOnlySalonPages(requestHostname(await headers(), ""))) {
    return (
      <html lang="en" className={fonts}>
        <body className="h-full bg-white text-stone-900 overflow-hidden">
          <IntlOnly messages={withStaffWords(messagesFor("en"), staffWords(null, "en"))}>{children}</IntlOnly>
        </body>
      </html>
    );
  }

  return (
    <html
      lang={lang}
      className={fonts}
    >
      <body className="h-full bg-background text-foreground overflow-hidden">
        <SessionProvider>
          <MeProvider>
            <LanguageProvider initial={lang} messages={messages} initialClock={clock} initialStaff={staff}>
              <MotionProvider>
                <DialogsProvider>
                  <MainWrapper>{children}</MainWrapper>
                </DialogsProvider>
              </MotionProvider>
            </LanguageProvider>
          </MeProvider>
        </SessionProvider>
      </body>
    </html>
  );
}
