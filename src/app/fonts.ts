import localFont from "next/font/local";

// The fonts ship with the app (the @fontsource-variable packages, OFL) rather
// than coming from Google Fonts. next/font/google downloads them during every
// build, so a bad answer from Google failed the deploy: one did, with
// "next/font/google queries have exactly one entry", on a change that never
// touched them. Latin, variable weight, as the Google versions were.
//
// Vietnamese takes letters the Latin files do not have (ơ, ư, đ, ạ…). Each
// face therefore comes in two files, Latin then Vietnamese, listed one after
// the other in the font stack (globals.css): a letter missing from the first
// is drawn from the second, in the same typeface. The Latin files carry no
// metric-matched fallback, which would otherwise come between the two and
// draw those letters in Arial.
const inter = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-sans",
  adjustFontFallback: false,
});
const interVietnamese = localFont({
  src: "../../node_modules/@fontsource-variable/inter/files/inter-vietnamese-wght-normal.woff2",
  weight: "100 900",
  variable: "--font-sans-vi",
  adjustFontFallback: false,
  preload: false,
});

// Titles and headline figures. Geometric, with a little warmth to it, so the
// app reads as designed rather than defaulted; Inter carries everything else.
const jakarta = localFont({
  src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-display",
  adjustFontFallback: false,
});
const jakartaVietnamese = localFont({
  src: "../../node_modules/@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-vietnamese-wght-normal.woff2",
  weight: "200 800",
  variable: "--font-display-vi",
  adjustFontFallback: false,
  preload: false,
});

const jetbrainsMono = localFont({
  src: "../../node_modules/@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2",
  weight: "100 800",
  variable: "--font-geist-mono",
});

/** Every face above, as the class names <html> carries. */
export const appFonts = `${inter.variable} ${interVietnamese.variable} ${jakarta.variable} ${jakartaVietnamese.variable} ${jetbrainsMono.variable} h-full antialiased`;
