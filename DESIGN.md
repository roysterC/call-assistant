---
name: Kikai
description: The salon's front desk, in sage; the salon's own pages, in the salon's colour.
colors:
  sage-ink: "#2d331a"
  sage-deep: "#5b6635"
  sage-mid: "#88994f"
  sage-soft: "#acbb7b"
  sage-pale: "#ccd5ae"
  sage-hairline: "#e1e6cf"
  sage-field: "#d6debe"
  sage-wash: "#ebeedf"
  sage-ground: "#f5f7ef"
  paper: "#fbfbf4"
  surface: "#ffffff"
  diary-lane: "#f7f8f1"
  cornsilk: "#fefae0"
  bronze: "#d4a373"
  bronze-deep: "#64411f"
  now-orange: "#e5894b"
  group-1: "#3f88d4"
  group-2: "#c47726"
  group-3: "#2f9455"
  group-4: "#b27ae8"
  group-5: "#7c4003"
  group-6: "#035787"
  group-7: "#256201"
  group-8: "#81237c"
  group-other: "#7a8a86"
  salon-ink: "#16121A"
  salon-cream: "#FFF4E8"
  salon-muted: "#5A4F63"
typography:
  display:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "1.65rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.01em"
  title:
    fontFamily: "Plus Jakarta Sans, Inter, sans-serif"
    fontSize: "0.95rem"
    fontWeight: 600
    lineHeight: 1.375
  body:
    fontFamily: "Inter, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.33
  diary-time:
    fontFamily: "Inter, sans-serif"
    fontSize: "20px"
    fontWeight: 800
    lineHeight: 1.1
    letterSpacing: "-0.01em"
    fontFeature: "tnum"
  salon-display:
    fontFamily: "Bricolage Grotesque, Arial Narrow, sans-serif"
    fontWeight: 800
    lineHeight: 0.9
    letterSpacing: "-0.02em"
    fontVariation: "'wdth' 75, 'opsz' 96"
  salon-text:
    fontFamily: "Instrument Sans, Inter, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
rounded:
  sm: "9.6px"
  md: "12.8px"
  lg: "16px"
  xl: "22.4px"
  panel: "28px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
components:
  button-primary:
    backgroundColor: "{colors.sage-deep}"
    textColor: "#fffef9"
    rounded: "{rounded.lg}"
    height: "32px"
    padding: "0 10px"
  button-outline:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.sage-ink}"
    rounded: "{rounded.lg}"
    height: "32px"
  button-ghost:
    textColor: "{colors.sage-ink}"
    rounded: "{rounded.lg}"
  input:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.sage-ink}"
    rounded: "{rounded.lg}"
    height: "32px"
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.xl}"
    padding: "16px"
  nav-item:
    textColor: "{colors.sage-ink}"
    rounded: "14px"
    height: "40px"
  nav-item-active:
    backgroundColor: "{colors.sage-ink}"
    textColor: "{colors.cornsilk}"
    rounded: "14px"
  diary-booking:
    textColor: "{colors.sage-ink}"
    rounded: "12px"
    padding: "6px 8px"
  badge-count:
    backgroundColor: "{colors.bronze}"
    textColor: "#32210f"
    rounded: "{rounded.pill}"
    height: "20px"
  salon-button:
    backgroundColor: "{colors.salon-ink}"
    textColor: "{colors.salon-cream}"
    rounded: "{rounded.pill}"
    height: "52px"
    padding: "0 24px"
---

# Design System: Kikai

Kikai has two visual worlds, and they never mix.

1. **The staff app** (everything behind sign-in: diary, conversations, clients, callbacks, sales, settings). This file's main subject.
2. **The salon's own pages** (`/s/<slug>`, the booking flow, the embed): the salon's brand, with Kikai as a quiet credit. See the last section.

## Overview

**Creative North Star: "The Sage Studio"**

A soft, natural workspace that whoever is on the desk (a therapist between clients, a stylist with wet hands, the owner) can glance at and understand at once. Sage greens on a pale ground, rounded and unshowy: it should feel like the calm back room of a good salon, not a dashboard. The page sits on a raised, rounded panel beside a light sage menu; the page you are on is the one dark thing in the menu, a pill.

Calm is the method, not a mood board. Contrast is spent on what a busy person needs right now (the time a client is due, who is free, what is waiting) and withheld from everything else. Surfaces are separated by tone and hairlines, with the faintest shadows. Colour carries meaning (a treatment group, something waiting, the current time) and is never decoration.

Density is moderate: real working screens, not airy marketing layouts. They hold a day of five team members, a client list, a settings page with many sections. The diary is the heart of the product and is designed to be read from a step back.

**Key Characteristics:**
- Light sage menu with a dark pill for the current page; content on a raised, rounded panel.
- Plus Jakarta Sans for titles, Inter for everything read; tabular figures for every time and price.
- Soft-and-calm components: hairline borders, faint shadows, gentle hovers, rounded corners from one radius token.
- The diary: one lane per team member, bookings as rounded cards in their treatment group's colour.
- Every kind of salon, in its own words: no trade is built in. The salon names its team from a fixed list (team member, stylist, therapist, technician, beautician, barber, artist; `src/lib/staff-word.ts`) and screens say that word through `{staff}` in the phrases, never a hard-coded "stylist" or "technician".
- Works in English and Vietnamese; every face carries Vietnamese diacritics.

## Colors

One sage family from ink to ground, a single warm bronze for "something is waiting", and the salon's own group colours, which live only in the diary.

### Primary
- **Sage Deep** (sage-deep): primary buttons, links, muted text on white (6.2:1), chart line one. The working colour of the app.
- **Sage Ink** (sage-ink): body text (13.1:1 on white), the current page's pill in the menu, the selected day in the date strip.

### Secondary
- **Waiting Bronze** (bronze): counts and dots for things waiting on a person (callbacks, notifications), always with dark bronze text (`#32210f`). Nothing else is this colour.

### Tertiary
- **Now Orange** (now-orange, the `--now` token): the current-time line and its pill in the diary, with ink text on the pill (5.0:1). Only that.
- **Group colours** (the salon's own): each group on the salon's price list (Facials, Waxing, Colour…) has a colour it picks with a colour picker in Settings → Services. A new group starts with the next of eight defaults (group-1 to group-8, `DEFAULT_COLOURS` in `src/lib/colour.ts`), checked with the dataviz validator against the white diary card: every pair at ΔE 15 or more, each 3:1 or more against white. Any colour can be picked, so the diary makes any colour work (`src/lib/service-colours.ts`): the fill is the colour at 18% over white under dark text, and the edge is darkened until it clears 3:1 against white. Services within a group step lighter and darker. A booking with no group, or whose service has gone, is grey (group-other); one under a renamed service takes the colour of the group sharing its most telling word.

### Neutral
- **Paper** (paper): the page panel and the app's canvas.
- **Sage Ground** (sage-ground): behind the panel, and the menu's own ground: the menu sits on the page's floor, the content is lifted off it.
- **Surface** (surface): cards, inputs, dialogs, the diary's grid.
- **Diary Lane** (diary-lane): a free stretch of a team member's column; closed or blocked time shows the diagonal stripes beneath.
- **Sage Hairline** (sage-hairline): borders and dividers. **Sage Field** (sage-field): input borders, a touch firmer. **Sage Wash** (sage-wash): hover and pressed surfaces.
- **Sage Mid** (sage-mid): focus rings.
- **Cornsilk** (cornsilk): text on the dark pill.

### Named Rules
**The One Warm Thing Rule.** Bronze means "a person is waiting". If it isn't a count or dot of things waiting, it isn't bronze.

**The Colour Is Data Rule.** Group colours appear only on bookings, their legend and the colour picker that sets them. A group's colour never decorates a heading, a button or a chart.

**The Red Is Stop Rule.** The palette has no colour that reads as "stop", so errors and destructive actions use the one red (`oklch(0.55 0.21 27)`). Waiting-too-long text uses it too, sparingly.

## Typography

**Display Font:** Plus Jakarta Sans (with Inter, then sans-serif)
**Body Font:** Inter (with its Vietnamese subset, then sans-serif)
**Mono Font:** JetBrains Mono, for codes and identifiers only

**Character:** a friendly geometric sans for titles over a workhorse sans for reading. Inter reads better at small sizes and has tabular figures for times and money. Plus Jakarta Sans sets its word space narrow, so headings get `word-spacing: 0.08em`.

### Hierarchy
- **Display** (600, 1.65rem, 1.25): the page title in PageHeader, one per page. No subtitle restating what the page is.
- **Title** (600, 0.95rem, 1.375): card and section titles.
- **Body** (400, 0.875rem, 1.5): everything read. 16px on iOS in text boxes, so the phone never zooms.
- **Small** (500 to 700, 13px): compact controls and list detail (filter chips, toggles, secondary lines in dense rows). The size between Label and Body.
- **Label** (500, 0.75rem): field labels, the second line of list rows, captions. Muted labels are Sage Deep, never grey.
- **Diary time** (800, 20px, tabular): a booking's start time, the largest thing on it, so the day can be read from a step back. The end time sits beside it at 12.5px.

### Named Rules
**The Tabular Rule.** Every time, price, count and booking number uses tabular figures.

**The One Title Rule.** A page has one display-size title. Sections below it use Title size.

## Layout

The app is a menu and a panel. On a laptop or larger the menu is a 248px column (a 76px icon rail when folded, and folded by default below 1280px) on the Sage Ground, and the page is a panel inset 12px from the window's edges with a 28px radius and the raised shadow. Pages either pad themselves to a max-width of 1280px (settings, sales, insights) or take the whole panel and scroll inside (diary, conversations, callbacks, clients).

On a phone (below 768px wide, or any screen under 500px tall) the menu becomes a light header (logo, notifications, language) and a floating tab bar along the bottom: a 68px pill, 16px in from the edges and clear of the home indicator, with the current tab as a dark bubble. Pages leave room for it at the bottom.

Spacing steps in 4px; groups are tight (8px), sections generous (24 to 32px). Touch targets are 44px or more on phones.

## Elevation & Depth

Tonal layering first, shadow second. The canvas, the panel and cards are three steps of the same pale family; hairlines separate rows. Shadows are faint and sage-tinted, never grey or black.

### Shadow Vocabulary
- **Surface** (`0 1px 2px rgb(45 51 26/.04), 0 1px 3px rgb(45 51 26/.04)`): cards and the diary grid at rest.
- **Raised** (`0 4px 6px -2px rgb(45 51 26/.05), 0 12px 24px -6px rgb(45 51 26/.10)`): the page panel, popovers, the phone's More sheet, alerts.
- **Booking** (`0 1px 2px rgb(45 51 26/.06), 0 4px 10px -4px rgb(45 51 26/.10)`): a booking card in the diary; deepens on hover.

### Named Rules
**The Nothing Heavier Rule.** No shadow darker than the Raised one. Anything heavier looks like a 2014 dashboard.

## Shapes

Rounded and soft, from one token: `--radius` is 16px, and the scale steps from it (sm 9.6, md 12.8, lg 16, xl 22.4px). The page panel and the menu are 28px; the phone's tab bar and badges are full pills; nav items are 14px. Borders are 1px hairlines; bookings and alerts take a 1.5px full border in their colour.

**The Whole Border Rule.** Colour goes round the whole shape or fills it. Never a stripe down one side of a rounded box.

## Components

### Buttons
- **Shape:** rounded from the radius token (16px, nearly a pill at 32px tall).
- **Primary:** Sage Deep with near-white text, a faint sage shadow; hover 90%.
- **Outline:** white with a Sage Field border; hover Sage Wash. **Ghost:** no fill until hover. **Destructive:** the red.
- **Icon alone:** a client's actions (Book, Call, message, email, Edit), beside their name or along the bottom of a phone; each has its name for a screen reader, and on hover where there is one. Anything that can't be undone keeps its words.
- **Pressed:** moves down 1px. **Focus:** a 3px Sage Mid ring at 50%.

### Cards / Containers
- **Corner Style:** 22.4px (xl). **Background:** white. **Shadow:** Surface. **Border:** a 1px Sage Hairline ring.
- **Internal Padding:** 16px, 12px for the small size.

### Inputs / Fields
- **Style:** white, a 1px Sage Field border, 16px radius, 32px tall.
- **Focus:** the border turns Sage Mid with a 3px ring. **Error:** red border and a red ring at 20%. **Disabled:** Sage Wash, 50%.

- **Either-or choices** (`src/components/ui/segmented.tsx`): two or three options in a Sage Wash track, the chosen one raised on white with the Surface shadow; 44px tall on a phone. For a choice that changes what shows under it (Owner or Staff; the salon's hours or their own; all services or only some).
- **Lines that open:** what would grow a page for ever or is seldom needed (a client's history, their patch test) is a line in a hairline card with its latest and a chevron, opening in a popup (a sheet from the bottom on a phone). Red when it wants doing.
- **Edit windows stay short:** one column, and anything with a row per day or per service (a team member's hours, their services) is a line with its summary that opens its own popup over the window, with Cancel and Done. Nothing in the popup changes until Done.

### Navigation
- **Menu:** light (`.sidebar-light`): Sage Ink names, Sage Deep icons and second lines, a Sage Wash hover; the current page a Sage Ink pill with cornsilk text. Counts are Waiting Bronze pills. The menu's colours are tokens (`--sidebar-*`), so the dark variant is one class away.
- **Phone:** the floating tab bar (Diary, Chats, Assistant, More); More opens a sheet of the rest.

### Chips
- **Filter chips** (clients, callbacks): full pills, white with a hairline; the selected one Sage Ink with white text and its count.

### The Diary (signature component)
- **Columns:** one lane per team member, separated by a 6px white gap, on the Diary Lane tint. Closed hours and blocked time show diagonal stripes; a team member's day off is hatched the same way with "Day off" in the lane. A day nobody can be booked says so once across the grid ("Closed", "Nobody's in").
- **Bookings:** rounded 12px cards, filled with their group's light tint and bordered 1.5px in its (darkened) colour, above the now line. The start time leads in Diary-time type; the end time beside it is dropped, never cut mid-number, when the card is narrow. A booking made by the receptionist and not yet seen has a 2px border and a NEW chip.
- **Status, in words** (the same in Day and Week): a finished booking takes a "Done" chip and a quieter Sage Ground fill; a no-show a red "No-show" chip and a dashed edge. Never opacity, which takes the text below 4.5:1. Each booking's accessible name carries its team member and status.
- **Double bookings** (an overbook made at the desk, ordinary in a salon) look like any other booking: no flag, colour or mark. They share the column side by side, across its whole width (the overbook strip gives way to them there), and each start time shrinks to the card's width (20, 16, then 13px) rather than being cut; a narrow card's "Done" keeps its tick.
- **Cancelled bookings** hold no time: a one-line pill at the start time ("4:30 Evie Clarke · Cancelled", name struck through; the word goes first on a narrow lane) that opens it; the time around it books like any free time.
- **Time:** hours large and bold in the gutter, half hours small; the current time is a Now Orange line with a pill on the clock.
- **Free time:** "1 h free" labels in Sage Deep under each gap.
- **Legend:** the salon's named groups, each with its colour, in price-list order.

## Do's and Don'ts

### Do:
- **Do** take colours from the tokens in `src/app/globals.css`; a new value goes there first.
- **Do** keep times, prices and counts tabular.
- **Do** give every control a hover, focus, pressed and disabled state, and 44px targets on phones.
- **Do** check every new string in Vietnamese, which runs longer.

### Don't:
- **Don't** write a trade into the staff app (nails, hair, "stylist", "technician"): say the salon's word for its team and its own group names.
- **Don't** put a coloured stripe down one side of a card, alert or booking.
- **Don't** use bronze for anything but "waiting", or a group colour outside the diary.
- **Don't** use a shadow heavier than Raised, or a grey or black one.
- **Don't** bring the salon pages' fonts, cream or salon colour into the staff app, or the sage into a salon's pages.

## The salon's own pages (the second world)

The client-facing pages (`src/components/online-booking/`) belong to the salon, not to Kikai. Their look is a poster: the salon's own colour (`--brand`, with `--brand-fg` and `--brand-ink` worked out for contrast) as the hero ground, cream (salon-cream) between sections, ink (salon-ink) for text, big narrow capitals in Bricolage Grotesque (salon-display) over Instrument Sans (salon-text), the salon's own photos in rounded rectangles, and an accent for stickers that turns cream when the salon's colour is warm (`accentFor`).

- **Buttons** are full pills, 52px tall on the page; every control presses in under a finger and dims instead with reduced motion (`salon.module.css`), with one focus ring in `--ring`, light on the salon's colour and on ink.
- **Photos** are the salon's own, uploaded in Settings › Website & booking (a team member's photo and bio in their Settings › Team edit window, where the same photo is also their picture in the staff app), never stock. The banner (stored as the "cover") runs edge to edge across the top of the hero; the headline, about and Book sit under it on the salon's colour. Every kind has one shape (`src/lib/photos/shape.ts`), and the owner frames each photo to it, by dragging and zooming, before it uploads or later with Adjust: banner 3:1, profile picture 1:1 (shown in a circle), "Our work" 1:1, team 4:5 (in the staff app the same photo is a circle, cut a little above the middle: `src/components/team-face.tsx`). Never show one at another shape. Photos other than the banner sit in rounded rectangles (16–28px corners). No arches or other cut-out shapes. Every photo is optional: without a banner the hero is the salon's colour with its headline, beside a cream card of whether it's open, its address and its number (the same card sits under a banner), a team member without a photo gets their initial on the salon's colour (and when nobody has one, the team are compact cards, initial beside name), and a salon with no photos at all gets a page that still looks finished.
- **The menu** is collapsed: each treatment group is one row (name, "N treatments · from £X", a round chevron) that opens on tap, on the salon's page and in booking alike. On the salon's page the first group starts open, so prices show before anything is tapped. A menu with one group shows open. A treatment's description opens in place under "Details". Closed groups are hidden, not left out, so the prices stay in the page for search engines. No photos inside the menu: a group with tagged work links to "Our work", filtered to that group.
- **Changing a photo** in Settings (`src/components/settings/photo-camera.tsx`): one round camera button on the picture's lower right corner, never links or buttons stacked beside it. It opens Change, Adjust and Remove with the recommended size and formats under them: a menu beside the picture, a bottom sheet on a phone. With no photo yet it goes straight to choosing one, and the size and formats show by the picture instead. It hides while a photo uploads. "Photos of your work" are the exception: tapping one opens its own panel, with its group and place.
- **Several treatments in one visit** (up to 4, one person, one after another): the time step shows the choice as a card on the brand colour, a row per treatment with a remove button and a "Together" total, and "+ Add another treatment" under it. Adding opens the menu again with "Added" on what's chosen, "+ Add" on the rest, and anything nobody can do as well greyed out (dashed border) with the reason in place of its price.
- **Who with** in booking shows the team's faces (64px circles, an ink ring on the chosen one) where the salon has photos, and a row of name pills where it has none.
- **Kikai** appears only as "Online booking by Kikai".
