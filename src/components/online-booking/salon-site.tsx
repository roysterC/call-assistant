/**
 * A salon's own one-page website (/s/<slug>), built entirely from its CRM
 * settings: name, profile picture, about, services and prices, team, opening
 * hours, address, phone and brand colour, and its clients' reviews. The salon edits those once, in
 * Settings, and the site and the diary can never disagree.
 *
 * The look: the salon's colour as a poster-like ground, big narrow capitals
 * for headings, cream between, and the salon's own photos (Settings ›
 * Website, src/lib/photos): a banner across the top, its profile picture
 * by its name, its team, and its work. Every photo is optional and never
 * stock; without one, the page uses the salon's colour in the same shapes
 * (the salon's initials in place of its picture).
 *
 * Built for someone on a phone who wants to book: under the banner, the
 * salon's name and rating, Book, and whether it's open and where; the
 * Services list says how long and how much on every row, each with its own
 * Book or Enquire; Book and Call stay at the bottom of the screen.
 */

import { ArrowDown, ArrowUpRight, MapPin, MessageCircle, Phone } from "lucide-react";
import { BookLink } from "./book-link";
import { CREAM, INK, MUTED, TEXT, displayStyle, salonFontVars } from "./fonts";
import type { PublicPhoto, PublicSalon } from "@/lib/online-booking";
import { accentFor, menuGroups, openStatus, weekHours } from "@/lib/online-booking/salon-page";
import { RATING_FROM } from "@/lib/online-booking/catalogue";
import { Stars, initialsOf } from "./salon-bits";
import { SalonReviews } from "./salon-reviews";
import { brandStyle, withQuery } from "./format";
import { SalonMenu } from "./salon-menu";
import { SalonGallery } from "./salon-gallery";
import styles from "./salon.module.css";

/** The four-point sparkle the page uses as its mark. */
function Sparkle({ size, fill = "currentColor", stroke, className }: { size: number; fill?: string; stroke?: string; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className={className}>
      <path
        d="M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z"
        fill={fill}
        stroke={stroke}
        strokeWidth={stroke ? 1.4 : undefined}
        strokeLinejoin="round"
      />
    </svg>
  );
}


/** How big the salon's name can be beside its picture, for how long it is. */
function nameSize(name: string): string {
  const n = name.length;
  if (n <= 16) return "clamp(32px, 5.4vw, 76px)";
  if (n <= 28) return "clamp(28px, 4.2vw, 60px)";
  return "clamp(24px, 3.2vw, 46px)";
}

/** The salon's profile picture, round, or its initials on cream where it has none. */
function Avatar({ photo, name, className, initialsClass, sizes }: { photo: PublicPhoto | null; name: string; className: string; initialsClass: string; sizes: string }) {
  if (photo) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={photo.src} srcSet={photo.srcSet} sizes={sizes} width={photo.width} height={photo.height} alt="" className={`${className} block shrink-0 rounded-full object-cover`} />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${className} ${initialsClass} flex shrink-0 items-center justify-center rounded-full`}
      style={{ ...displayStyle, background: CREAM, color: "var(--brand)", letterSpacing: "-0.02em" }}
    >
      {initialsOf(name)}
    </span>
  );
}

/**
 * The salon's name across the footer, as big as its length allows: about
 * 150vw shared between its letters, so it fills the width without running
 * off it. The floor is low enough for a long name on a phone; a name too
 * long even for that wraps (the wordmark is allowed to) rather than being
 * cut off.
 */
function wordmarkSize(name: string): string {
  const n = Math.max(4, name.length);
  return `clamp(28px, ${Math.min(22, 150 / n).toFixed(1)}vw, 320px)`;
}

const BUTTON = `${styles.press} inline-flex min-h-[52px] items-center gap-2.5 rounded-full px-6 text-base font-semibold hover:-translate-y-0.5`;
/** A round outline button on cream (call), filled in ink while pressed. */
const ROUND = `${styles.press} flex shrink-0 items-center justify-center rounded-full border-[1.5px] active:bg-[#16121A] active:text-[#FFF4E8]`;
/** A light focus ring on the salon's colour (salon.module.css). */
const ON_BRAND = "[--ring:var(--brand-fg)]";
const SECTION_H2 = "m-0 text-[48px] md:text-[clamp(56px,6vw,88px)]";
const WRAP = "mx-auto w-full max-w-[1280px] px-4 md:px-[clamp(24px,4vw,56px)]";

export function SalonSite({
  salon,
  takesBookings,
  bookPath,
  messageUs,
}: {
  salon: PublicSalon;
  takesBookings: boolean;
  /** The booking flow's path on the address this page was opened on. */
  bookPath: string;
  /** Where to send a photo of a design to be quoted: the salon's Instagram or WhatsApp. */
  messageUs: { label: string; href: string } | null;
}) {
  const tel = salon.phone ? `tel:${salon.phone.replace(/\s+/g, "")}` : null;
  const status = openStatus(salon.hours, salon.timeZone);
  const week = weekHours(salon.hours, salon.timeZone);
  const hasHours = week.some((d) => !d.closed);
  const groups = menuGroups(salon.menu);
  const anyPriced = salon.menu.some((s) => s.priceMinor !== null);
  const anyEnquire = salon.menu.some((s) => s.mode === "enquire");
  const rated = salon.reviews.count >= RATING_FROM && salon.reviews.average !== null;
  const address = salon.address ? salon.address.replace(/\s*\n\s*/g, ", ") : null;
  const addressLines = salon.address ? salon.address.split(/\s*(?:\n|,)\s*/).filter(Boolean) : [];
  const maps = salon.address
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${salon.name}, ${salon.address}`)}`
    : null;
  const today = week.find((d) => d.today) ?? null;
  // The hero's card: only when there is something to put in it.
  const visit = Boolean(status || address || tel);
  // Clients pick who they see (catalogue.ts): only then does a card book that person.
  const pickable = salon.stylists.length > 0;
  const teamPhotos = salon.team.some((p) => p.photo);
  const workByGroup: Record<string, number> = {};
  for (const w of salon.work) if (w.group) workByGroup[w.group] = (workByGroup[w.group] ?? 0) + 1;
  const brandButton = { background: "var(--brand-fg)", color: "var(--brand)" };
  const inkButton = { background: INK, color: CREAM };

  return (
    <div
      data-salon-root=""
      className={`${salonFontVars} ${styles.root} h-dvh overflow-y-auto antialiased selection:bg-[#16121A] selection:text-[#EFE3FF]`}
      style={{ ...brandStyle(salon.brandColor, CREAM), ["--pop" as string]: accentFor(salon.brandColor), background: CREAM, color: INK, fontFamily: TEXT }}
    >
      <header className="@container sticky top-0 z-10 border-b-[1.5px]" style={{ background: CREAM, borderColor: INK }}>
        <div className={`${WRAP} flex h-16 items-center gap-4 md:h-[76px] md:gap-7`}>
          <a href="#top" className="flex min-h-11 min-w-0 flex-1 items-center gap-2 no-underline @[56rem]:flex-none" style={{ color: INK }}>
            <span
              className="block min-w-0 truncate text-[24px] leading-[1.1] md:text-[28px]"
              style={{ ...displayStyle, textTransform: "none", letterSpacing: "-0.03em", fontVariationSettings: "'wdth' 75, 'opsz' 48" }}
            >
              {salon.name}
            </span>
            {salon.profile ? (
              <Avatar photo={salon.profile} name={salon.name} sizes="32px" className="order-first h-8 w-8" initialsClass="" />
            ) : (
              <Sparkle size={18} fill="none" stroke={INK} className="shrink-0" />
            )}
          </a>
          <nav aria-label="Sections" className="hidden flex-1 justify-center gap-7 whitespace-nowrap text-[15px] font-medium @[56rem]:flex">
            {groups.length > 0 && <a href="#services">Services</a>}
            {salon.team.length > 0 && <a href="#team">Team</a>}
            {salon.work.length > 0 && <a href="#work">Our work</a>}
            <a href="#reviews">Reviews</a>
            <a href="#visit">Find us</a>
          </nav>
          {status && (
            <span className="hidden shrink-0 items-center gap-2 whitespace-nowrap text-sm font-medium @[70rem]:inline-flex" style={{ color: "#3D3447" }}>
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full"
                style={{ background: status.open ? "#1F7A4A" : "#9a9196", boxShadow: status.open ? "0 0 0 4px rgba(31,122,74,.16)" : undefined }}
              />
              {status.text}
            </span>
          )}
          {tel && (
            <a
              href={tel}
              aria-label={`Call ${salon.phone}`}
              className={`${ROUND} h-11 w-11 shrink-0 @[76rem]:hidden`}
              style={{ borderColor: INK }}
            >
              <Phone className="h-5 w-5" aria-hidden="true" />
            </a>
          )}
          {tel && (
            <a href={tel} className="hidden shrink-0 items-center gap-2 whitespace-nowrap text-[15px] font-semibold tabular-nums @[76rem]:inline-flex">
              <Phone className="h-4 w-4" aria-hidden="true" />
              {salon.phone}
            </a>
          )}
          {takesBookings && (
            <BookLink
              href={withQuery(bookPath)}
              className={`${styles.press} hidden min-h-[46px] shrink-0 items-center gap-2.5 whitespace-nowrap rounded-full px-5 text-[15px] font-semibold hover:-translate-y-0.5 md:inline-flex`}
              style={inkButton}
            >
              Book now
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </BookLink>
          )}
        </div>
      </header>

      <main id="top">
        {/* Hero: the salon's own banner across the top, if it has one, then its words and how to find it, on its colour */}
        <section className={`${ON_BRAND} overflow-hidden`} style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
          {salon.cover && (
            // The banner at its own shape (a logo or lettering in it stays whole), never taller than most of the screen.
            <div className="border-b-[1.5px]" style={{ borderColor: INK, background: "color-mix(in srgb, var(--brand-fg) 14%, var(--brand))" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={salon.cover.src}
                srcSet={salon.cover.srcSet}
                sizes="100vw"
                width={salon.cover.width}
                height={salon.cover.height}
                fetchPriority="high"
                alt={salon.cover.alt ?? `${salon.name}`}
                className="mx-auto block h-auto max-h-[min(68vh,620px)] w-full max-w-[2400px] object-cover"
              />
            </div>
          )}
          <div className={WRAP}>
            <div
              className={`grid items-center gap-[18px] pb-6 pt-[22px] md:gap-[clamp(24px,4vw,64px)] ${salon.cover ? "md:py-14" : "md:py-20"} ${
                visit ? "md:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)]" : ""
              }`}
            >
              <div className="flex min-w-0 flex-col gap-4 md:gap-8">
                {/* Who: the salon's picture (as on its socials), its name, and what clients say. */}
                <div className="flex min-w-0 items-center gap-3.5 md:gap-7">
                  <Avatar
                    photo={salon.profile}
                    name={salon.name}
                    sizes="(min-width: 768px) 132px, 64px"
                    className="h-16 w-16 border-[3px] md:h-[132px] md:w-[132px]"
                    initialsClass="text-[24px] md:text-[46px]"
                  />
                  <div className="flex min-w-0 flex-col gap-0.5 md:gap-1.5">
                    <h1 className="m-0 [overflow-wrap:anywhere]" style={{ ...displayStyle, fontSize: nameSize(salon.name), lineHeight: 0.92 }}>
                      {salon.name}
                    </h1>
                    {rated && (
                      <a
                        href="#reviews"
                        className="inline-flex min-h-8 items-center gap-2 self-start text-[15px] font-semibold no-underline md:min-h-11 md:gap-2.5 md:text-[18px]"
                      >
                        <Stars rating={salon.reviews.average!} size={17} color="var(--pop)" label={false} />
                        <span className="tabular-nums">{salon.reviews.average!.toFixed(1)}</span>
                        <span className="font-medium tabular-nums underline decoration-[1.5px] underline-offset-4 opacity-90">
                          {salon.reviews.count} reviews
                        </span>
                      </a>
                    )}
                  </div>
                </div>
                {takesBookings ? (
                  <div className="flex flex-nowrap items-center gap-1.5 md:gap-6">
                    <BookLink href={withQuery(bookPath)} className={`${BUTTON} max-md:min-h-12 max-md:px-[18px] max-md:text-[15px]`} style={brandButton}>
                      Book an appointment
                      <ArrowUpRight className="h-[18px] w-[18px]" aria-hidden="true" />
                    </BookLink>
                    {groups.length > 0 && (
                      <a
                        href="#services"
                        className={`${styles.press} inline-flex min-h-12 items-center gap-2 whitespace-nowrap px-1 text-[15px] font-semibold active:opacity-70 md:min-h-[52px] md:text-base`}
                      >
                        See prices
                        <ArrowDown className="h-[18px] w-[18px]" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                ) : (
                  tel && (
                    <a href={tel} className={`${BUTTON} max-md:min-h-12 max-md:text-[15px]`} style={{ ...brandButton, alignSelf: "flex-start" }}>
                      <Phone className="h-[18px] w-[18px]" aria-hidden="true" /> Call {salon.phone}
                    </a>
                  )
                )}
              </div>

              {/* Whether it's open, today's hours, where it is and its number: what someone deciding to come wants first. */}
              {visit && (
                <div
                  className="flex min-w-0 flex-col rounded-[20px] border-[1.5px] px-4 py-1 [--ring:#16121A] md:rounded-[24px] md:px-6 md:py-2"
                  style={{ background: CREAM, color: INK, borderColor: INK, boxShadow: "0 18px 40px -26px rgba(22,18,26,.6)" }}
                >
                  {status && (
                    <div className="flex min-h-[46px] items-center justify-between gap-3 md:items-start md:gap-4 md:py-4">
                      <span className="flex min-w-0 items-center gap-2.5 text-[15px] font-semibold leading-snug md:text-[17px]">
                        <span
                          aria-hidden="true"
                          className="h-2 w-2 shrink-0 rounded-full md:h-2.5 md:w-2.5"
                          style={{ background: status.open ? "#1F7A4A" : "#9a9196", boxShadow: status.open ? "0 0 0 4px rgba(31,122,74,.16)" : undefined }}
                        />
                        <span className="min-w-0">
                          {today?.closed && <span className="block text-[15px] font-medium max-md:hidden" style={{ color: MUTED }}>Closed today</span>}
                          {status.text}
                        </span>
                      </span>
                      <a
                        href="#visit"
                        className="-my-1 inline-flex min-h-11 shrink-0 items-center text-[14px] font-semibold underline decoration-[1.5px] underline-offset-4 md:-my-2 md:text-[15px]"
                      >
                        Hours
                      </a>
                    </div>
                  )}
                  {address && (
                    <div
                      className={`flex min-h-[46px] items-center justify-between gap-3 md:items-start md:gap-4 md:py-4 ${status ? "border-t" : ""}`}
                      style={{ borderColor: "rgb(22 18 26 / 0.18)" }}
                    >
                      <span className="flex min-w-0 items-center gap-2.5 text-[14px] leading-snug md:items-start md:text-[16px]">
                        <MapPin className="h-4 w-4 shrink-0 md:mt-0.5 md:h-[18px] md:w-[18px]" aria-hidden="true" />
                        <span className="min-w-0 max-md:truncate">{address}</span>
                      </span>
                      {maps && (
                        <a
                          href={maps}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="-my-1 inline-flex min-h-11 shrink-0 items-center text-[14px] font-semibold underline decoration-[1.5px] underline-offset-4 md:-my-2 md:text-[15px]"
                        >
                          Directions
                        </a>
                      )}
                    </div>
                  )}
                  {/* On a phone the number is in the header and the bar at the bottom: two lines here are enough. */}
                  {tel && (
                    <div className={`items-center py-3 md:flex ${status || address ? "hidden border-t" : "flex"}`} style={{ borderColor: "rgb(22 18 26 / 0.18)" }}>
                      <a href={tel} className="inline-flex min-h-11 items-center gap-2.5 text-[16px] font-semibold tabular-nums">
                        <Phone className="h-[18px] w-[18px]" aria-hidden="true" />
                        {salon.phone}
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Services: one group open at a time; every row says how long, how much, and books itself or asks */}
        {groups.length > 0 && (
          <section id="services" className="scroll-mt-20">
            <div className={`${WRAP} flex flex-col gap-8 py-16 md:gap-12 md:py-28`}>
              <div className="flex flex-wrap items-end justify-between gap-x-12 gap-y-4">
                <h2 className={SECTION_H2} style={displayStyle}>
                  Services
                </h2>
                <p className="m-0 max-w-[44ch] text-[17px] leading-relaxed" style={{ color: MUTED }}>
                  {takesBookings
                    ? anyEnquire
                      ? "Book to see free times, or Enquire and we\u2019ll contact you. You pay at the salon."
                      : "Book to see free times. You pay at the salon."
                    : `${tel ? `Call us on ${salon.phone} to book.` : "Get in touch to book."}${anyEnquire ? " For anything marked Enquire, send us a message and we\u2019ll contact you." : ""}`}
                </p>
              </div>
              <SalonMenu
                services={salon.menu}
                takesBookings={takesBookings}
                bookPath={bookPath}
                showWho={salon.stylists.length > 1}
                workByGroup={workByGroup}
                slug={salon.slug}
                salonName={salon.name}
                salonPhone={salon.phone}
              />
              {anyPriced && (
                <p className="m-0 text-sm" style={{ color: MUTED }}>
                  Prices are a guide: some treatments are priced after a consultation.
                </p>
              )}
            </div>
          </section>
        )}

        {/* The team, opening with the salon's own words about itself. Without a team listed, those words alone, as About us. */}
        {(salon.team.length > 0 || salon.about) && (
          <section id="team" className="scroll-mt-20 border-t-[1.5px]" style={{ borderColor: INK }}>
            <div className={`${WRAP} flex flex-col gap-10 py-16 md:gap-14 md:py-28`}>
              <div className="flex flex-col gap-6 md:gap-8">
              <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
                <h2 className={SECTION_H2} style={displayStyle}>
                  {salon.team.length > 0 ? "Team" : "About us"}
                </h2>
                {salon.team.length > 0 && takesBookings && pickable && (
                  <p className="m-0 max-w-[38ch] text-[17px] leading-relaxed" style={{ color: MUTED }}>
                    Pick someone you know, or book anyone and we&rsquo;ll show you every free time.
                  </p>
                )}
              </div>
              {salon.about && <p className="m-0 max-w-[52ch] whitespace-pre-line text-[20px] leading-[1.45] md:text-[24px]">{salon.about}</p>}
              </div>
              {salon.team.length > 0 && (
              <ul className={`m-0 grid list-none p-0 ${teamPhotos ? "grid-cols-2 gap-4 md:gap-5 lg:grid-cols-4" : `grid-cols-1 gap-3 sm:grid-cols-2 md:gap-4 ${salon.team.length % 3 === 0 && salon.team.length % 4 !== 0 ? "lg:grid-cols-3" : "lg:grid-cols-4"}`}`}>
                {salon.team.map((p) => {
                  const canBook = takesBookings && pickable && salon.stylists.some((x) => x.name === p.name);
                  const first = p.name.trim().split(/\s+/)[0];
                  const body = (
                    <>
                      {p.photo ? (
                        <span className="block aspect-[4/5] overflow-hidden" style={{ background: "rgb(22 18 26 / 0.06)" }}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={p.photo.src}
                            srcSet={p.photo.srcSet}
                            sizes="(min-width: 1024px) 300px, 50vw"
                            width={p.photo.width}
                            height={p.photo.height}
                            loading="lazy"
                            alt=""
                            className="block h-full w-full object-cover"
                          />
                        </span>
                      ) : teamPhotos ? (
                        // Beside others' photos: the same shape in the salon's colour, with their initial.
                        <span
                          aria-hidden="true"
                          className="flex aspect-[4/5] items-center justify-center text-[64px] md:text-[88px]"
                          style={{ ...displayStyle, background: "var(--brand)", color: "var(--brand-fg)" }}
                        >
                          {p.name.trim()[0]?.toUpperCase()}
                        </span>
                      ) : (
                        <span
                          aria-hidden="true"
                          className="ml-4 mt-4 flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-[24px] md:ml-5 md:mt-5 md:h-14 md:w-14 md:text-[28px]"
                          style={{ ...displayStyle, background: "var(--brand)", color: "var(--brand-fg)" }}
                        >
                          {p.name.trim()[0]?.toUpperCase()}
                        </span>
                      )}
                      <span className={`flex min-w-0 flex-1 flex-col gap-1.5 ${teamPhotos ? "p-4 md:p-6" : "py-4 pr-4 md:py-5 md:pr-5"}`}>
                        <span className={teamPhotos ? "text-[24px] md:text-[32px]" : "pt-1 text-[26px] md:text-[30px]"} style={displayStyle}>
                          {p.name}
                        </span>
                        {p.role && (
                          <span className="text-[14px] font-semibold md:text-[15px]" style={{ color: MUTED }}>
                            {p.role}
                          </span>
                        )}
                        {p.bio && <span className="mt-1 text-[14px] leading-normal text-[#3D3447] md:text-[15px]">{p.bio}</span>}
                        {canBook && (
                          <span className="mt-auto pt-3 text-[15px] font-bold underline decoration-[1.5px] underline-offset-4">
                            Book with{" "}
                            <span className="whitespace-nowrap">
                              {first}
                              <ArrowUpRight className="ml-1 inline h-4 w-4 align-[-2px]" aria-hidden="true" />
                            </span>
                          </span>
                        )}
                      </span>
                    </>
                  );
                  // Without photos, a compact card: their initial beside their name, not a tall empty one.
                  const card = `flex h-full overflow-hidden rounded-[20px] border-[1.5px] bg-white md:rounded-[24px] ${teamPhotos ? "flex-col" : "flex-row gap-4"}`;
                  return (
                    <li key={p.name} className="min-w-0">
                      {canBook ? (
                        <BookLink
                          href={withQuery(bookPath, { stylist: p.name })}
                          className={`${card} ${styles.pressWide} hover:-translate-y-0.5 active:bg-[#FBF3EA]`}
                          style={{ borderColor: INK }}
                        >
                          {body}
                        </BookLink>
                      ) : (
                        <div className={card} style={{ borderColor: INK }}>
                          {body}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              )}
            </div>
          </section>
        )}

        {salon.work.length > 0 && (
          <section id="work" className="scroll-mt-20 border-t-[1.5px] bg-white" style={{ borderColor: INK }}>
            <div className={`${WRAP} flex flex-col gap-8 py-16 md:gap-12 md:py-28`}>
              <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
                <h2 className={SECTION_H2} style={displayStyle}>
                  Our work
                </h2>
                <p className="m-0 max-w-[40ch] text-[17px] leading-relaxed" style={{ color: MUTED }}>
                  Recent work from the team. See something you like? Show us when you come in.
                </p>
              </div>
              <SalonGallery photos={salon.work} salonName={salon.name} />
            </div>
          </section>
        )}

        <SalonReviews slug={salon.slug} salonName={salon.name} reviews={salon.reviews} headingClass={SECTION_H2} wrapClass={WRAP} />

        {messageUs && (
          <section className={`${ON_BRAND} overflow-hidden`} style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
            <div className={`${WRAP} flex flex-col gap-10 py-16 md:gap-12 md:py-28`}>
              <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
                <h2 className={SECTION_H2} style={displayStyle}>
                  Got a question?
                </h2>
                <div className="flex max-w-[42ch] flex-col gap-4">
                  <p className="m-0 text-[17px] leading-relaxed">
                    Send us a photo or a question about any treatment and we&rsquo;ll get back to you.
                  </p>
                  <a
                    href={messageUs.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`${BUTTON} self-start`}
                    style={brandButton}
                  >
                    <MessageCircle className="h-[18px] w-[18px]" aria-hidden="true" />
                    {messageUs.label}
                  </a>
                </div>
              </div>
            </div>
          </section>
        )}

        <section id="visit" className="scroll-mt-20 border-t-[1.5px]" style={{ borderColor: INK, background: "color-mix(in srgb, var(--brand) 16%, #FFF4E8)" }}>
          <div className={`${WRAP} grid items-start gap-12 py-16 md:grid-cols-2 md:gap-[clamp(32px,5vw,80px)] md:py-28`}>
            <div className="flex min-w-0 flex-col gap-6">
              <h2 className={SECTION_H2} style={displayStyle}>
                Find us
              </h2>
              <address className="flex flex-col text-lg not-italic leading-relaxed">
                <strong className="text-[20px]">{salon.name}</strong>
                {addressLines.map((l, i) => (
                  <span key={i}>{l}</span>
                ))}
              </address>
              <div className="flex flex-wrap gap-3">
                {maps && (
                  <a href={maps} target="_blank" rel="noopener noreferrer" className={BUTTON} style={inkButton}>
                    <MapPin className="h-[18px] w-[18px]" aria-hidden="true" /> Directions
                  </a>
                )}
                {tel && (
                  <a href={tel} className={`${BUTTON} border-[1.5px] active:bg-[#16121A] active:text-[#FFF4E8]`} style={{ borderColor: INK }}>
                    <Phone className="h-[18px] w-[18px]" aria-hidden="true" /> {salon.phone}
                  </a>
                )}
              </div>
            </div>
            {hasHours && (
              <table className="w-full border-collapse text-[17px] tabular-nums">
                <caption className="pb-3 text-left text-[20px] font-bold">Opening hours</caption>
                <tbody>
                  {week.map((d, i) => (
                    <tr
                      key={d.day}
                      className={`border-t-[1.5px] ${i === week.length - 1 ? "border-b-[1.5px]" : ""}`}
                      style={{ borderColor: INK, ...(d.today ? { background: "var(--brand)", color: "var(--brand-fg)" } : {}) }}
                    >
                      <th scope="row" className={`px-3 py-3 text-left ${d.today ? "font-bold" : "font-medium"}`}>
                        {d.day}
                        {d.today && <span className="font-medium"> (today)</span>}
                      </th>
                      <td className={`px-3 py-3 text-right ${d.today ? "font-bold" : ""}`} style={d.closed && !d.today ? { color: MUTED } : undefined}>
                        {d.text}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </main>

      <footer className={`${ON_BRAND} overflow-hidden border-t-[1.5px]`} style={{ background: "var(--brand)", color: "var(--brand-fg)", borderColor: INK }}>
        {/* On phones, clear of the Book bar pinned to the bottom of the screen. */}
        <div className={`${WRAP} flex flex-col gap-10 pt-14 ${takesBookings ? "pb-32 md:pb-8" : "pb-8"}`}>
          {takesBookings && (
            <div className="flex flex-wrap items-center justify-between gap-6">
              <p className="m-0 max-w-[26ch] text-[20px] font-semibold">Ready when you are.</p>
              <BookLink href={withQuery(bookPath)} className={BUTTON} style={brandButton}>
                Book an appointment
                <ArrowUpRight className="h-[18px] w-[18px]" aria-hidden="true" />
              </BookLink>
            </div>
          )}
          <div
            aria-hidden="true"
            className="[overflow-wrap:anywhere]"
            style={{ ...displayStyle, fontSize: wordmarkSize(salon.name), lineHeight: 0.85, letterSpacing: "-0.04em", textTransform: "lowercase" }}
          >
            {salon.name}
          </div>
          <div className="flex flex-wrap justify-between gap-x-6 gap-y-2 text-sm">
            <span>
              {salon.name}
              {address ? ` · ${address}` : ""}
            </span>
            <span className="flex flex-wrap gap-x-5">
              {tel && (
                <a href={tel} className="-my-3 inline-flex min-h-11 items-center underline-offset-4 active:underline">
                  {salon.phone}
                </a>
              )}
              <span>{takesBookings ? "Online booking by Kikai" : "Website by Kikai"}</span>
            </span>
          </div>
        </div>
      </footer>

      {takesBookings && (
        <div
          className="fixed inset-x-0 bottom-0 z-20 flex gap-2.5 border-t-[1.5px] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3 md:hidden"
          style={{ background: CREAM, borderColor: INK }}
        >
          {tel && (
            <a
              href={tel}
              aria-label={`Call ${salon.phone}`}
              className={`${ROUND} h-14 w-14`}
              style={{ borderColor: INK }}
            >
              <Phone className="h-[22px] w-[22px]" aria-hidden="true" />
            </a>
          )}
          <BookLink
            href={withQuery(bookPath)}
            className={`${styles.press} flex h-14 flex-1 items-center justify-center gap-2.5 overflow-hidden rounded-full text-[17px] font-semibold`}
            style={inkButton}
          >
            Book an appointment
            <ArrowUpRight className="h-[18px] w-[18px]" aria-hidden="true" />
          </BookLink>
        </div>
      )}
    </div>
  );
}
