"use client";

/**
 * Settings › Website & booking: the salon's page (src/app/(salon)/s) and
 * booking from it, beside a phone-shaped preview of the page as it will look
 * (src/app/(salon)/site-preview; on a narrower screen, behind a Preview
 * button).
 *
 * In order: the page's address and switch, which services show and how
 * (site-services-picker.tsx), booking on a website the salon already has
 * (own-site-booking.tsx); how the page looks (banner, words, colour); photos
 * of the salon's work; online booking; and the chat on the page.
 *
 * Services, prices, team, hours, address and phone are not repeated here: the
 * page reads them from the rest of Settings (src/lib/online-booking).
 */

import { useEffect, useId, useRef, useState } from "react";
import { AlertTriangle, Check, ChevronRight, Copy, Eye, ExternalLink } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, PHONE_FULL_SCREEN } from "@/components/ui/dialog";
import { SettingsSection } from "@/components/settings/settings-section";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PageChat } from "@/components/settings/page-chat";
import { SiteServicesPicker, siteModesSummary } from "@/components/settings/site-services-picker";
import { OwnSiteBooking } from "@/components/settings/own-site-booking";
import { onPreviewReady, sendPreviewDraft, type PreviewDraft } from "@/components/online-booking/site-preview";
import { withAsOrg } from "@/lib/api-fetch";
import type { SiteMode } from "@/lib/catalogue";
import type { SalonService } from "@/lib/salon-config";
import { DEFAULT_BRAND_COLOR, SITE_ABOUT_MAX, SITE_HEADLINE_MAX } from "@/lib/online-booking/catalogue";
import { useT } from "@/components/providers/language-provider";
import type { Translate } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface OnlineSettings {
  /** The salon's page is up (with booking or without). */
  websiteEnabled: boolean;
  /** Its Book buttons: clients book online. Only with the page up. */
  onlineBookingEnabled: boolean;
  siteHeadline: string;
  siteAbout: string;
  /** Set in Settings › Salon; the page shows it. */
  siteAddress: string;
  siteBrandColor: string | null;
  onlineMaxDaysAhead: number;
  onlineStylistChoice: boolean;
  /** The chat shown on the page (src/lib/salon-chat.ts, set up in PageChat), or null. */
  siteChatSiteId: string | null;
}

/** From the settings API's row. */
export function onlineSettingsFrom(s: Record<string, unknown> | undefined | null): OnlineSettings {
  const booking = s?.onlineBookingEnabled === true;
  return {
    // A salon that took bookings before the page had a switch of its own has its page up.
    websiteEnabled: s?.websiteEnabled === true || booking,
    onlineBookingEnabled: booking,
    siteHeadline: typeof s?.siteHeadline === "string" ? s.siteHeadline : "",
    siteAbout: typeof s?.siteAbout === "string" ? s.siteAbout : "",
    siteAddress: typeof s?.siteAddress === "string" ? s.siteAddress : "",
    siteBrandColor: typeof s?.siteBrandColor === "string" ? s.siteBrandColor : null,
    onlineMaxDaysAhead: typeof s?.onlineMaxDaysAhead === "number" ? s.onlineMaxDaysAhead : 56,
    onlineStylistChoice: s?.onlineStylistChoice !== false,
    siteChatSiteId: typeof s?.siteChatSiteId === "string" ? s.siteChatSiteId : null,
  };
}

const AHEAD_CHOICES = [7, 14, 28, 56, 84, 182];

/** "2 weeks", "6 months", or days for anything else. */
function aheadLabel(days: number, t: Translate): string {
  if (days === 182) return t("online.months", { n: 6 });
  return days % 7 === 0 ? t("online.weeks", { n: days / 7 }) : t("online.days", { n: days });
}

const SWATCHES = ["#9d3b5e", "#1f4e5f", "#7a4b2a", "#3f5f2a", "#1c1917"];

/** A button that copies `value`, and says so. */
function CopyButton({ value, label, className }: { value: string; label: string; className?: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard: the address is on screen to select by hand.
    }
  };
  return (
    <Button type="button" variant="outline" className={cn("h-11 gap-1.5 md:h-9", className)} onClick={copy}>
      {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
      {copied ? t("online.copied") : label}
    </Button>
  );
}

/** A row of the tab's lists: its name, what it is set to, and a switch or an arrow. */
function Row({
  title,
  value,
  onClick,
  children,
}: {
  title: string;
  value?: string;
  /** The row opens something (an arrow on the right). */
  onClick?: () => void;
  /** Or a control on the right, labelled by the row's title. */
  children?: (titleId: string) => React.ReactNode;
}) {
  const id = useId();
  const body = (
    <span className="min-w-0 flex-1">
      <span id={id} className="block font-semibold">
        {title}
      </span>
      {value && <span className="block text-[13px] text-muted-foreground">{value}</span>}
    </span>
  );
  const cls = "flex min-h-14 w-full items-center gap-3.5 border-t border-border/70 px-4 py-2 text-left first:border-t-0";
  if (onClick)
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(cls, "hover:bg-accent/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
      >
        {body}
        <ChevronRight className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      </button>
    );
  return (
    <div className={cls}>
      {body}
      {children?.(id)}
    </div>
  );
}

function Rows({ children }: { children: React.ReactNode }) {
  return <div className="overflow-hidden rounded-[14px] border bg-card">{children}</div>;
}

/**
 * The page in a frame. `scaled`: a phone's width drawn at 300px, beside the
 * settings; otherwise as wide as the frame it is in (the Preview popup).
 */
function PreviewFrame({
  src,
  draft,
  saved,
  photosKey,
  scaled,
  title,
}: {
  src: string;
  draft: PreviewDraft;
  saved: unknown;
  photosKey: string;
  scaled: boolean;
  title: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(draft);
  const sent = JSON.stringify(draft);
  useEffect(() => {
    latest.current = draft;
    sendPreviewDraft(frame.current, draft);
    // The draft is a new object each render; what matters is what is in it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sent]);
  // It asks for the draft when it has loaded, and again after each reload.
  useEffect(() => onPreviewReady(() => sendPreviewDraft(frame.current, latest.current)), []);
  // Saved changes and new photos are read again from the server.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    frame.current?.contentWindow?.location.reload();
  }, [saved, photosKey]);

  if (!scaled) return <iframe ref={frame} src={src} title={title} className="block h-full w-full border-0 bg-white" />;
  // 390 by 844 (a phone), drawn at 300 wide.
  return (
    <div className="h-[649px] w-[300px] overflow-hidden rounded-[26px] bg-white">
      <iframe
        ref={frame}
        src={src}
        title={title}
        tabIndex={-1}
        className="block h-[844px] w-[390px] origin-top-left scale-[0.7692] border-0"
      />
    </div>
  );
}

export function OnlineBookingSettings({
  value,
  onChange,
  slug,
  bookingOrigin,
  salonSite,
  live,
  services,
  onSiteModes,
  notReady,
  chatbotEnabled,
  businessName,
  contactPhone,
  banner,
  photosNotice,
  work,
  saved,
  photosKey = "",
}: {
  value: OnlineSettings;
  onChange: (v: OnlineSettings) => void;
  /** The salon's slug, for its web address. */
  slug: string | null;
  /** Where salons' pages are given out (book.getkikai.com), or null for this app's /s/. */
  bookingOrigin?: string | null;
  /** The salon's own address (https://<slug>.getkikai.com), when it has one. */
  salonSite?: string | null;
  /** The page is up, as saved: its links work. */
  live: boolean;
  services: SalonService[];
  /** How services show on the page, by id, from the services popup. */
  onSiteModes: (modes: Record<string, SiteMode>) => void;
  /** The diary cannot take bookings yet. */
  notReady: boolean;
  /** Website chat is on for the salon (Kikai switches it on), so a chat can go on the page. */
  chatbotEnabled: boolean;
  /** The salon's name, which its chat answers as to begin with, and the page's. */
  businessName: string;
  /** The salon's phone, for the preview. */
  contactPhone: string;
  /** The banner's field (site-photos.tsx), for the owner. */
  banner?: React.ReactNode;
  /** Why photos can't be added just now, if they can't. */
  photosNotice?: React.ReactNode;
  /** The work gallery's section (site-photos.tsx), for the owner. */
  work?: React.ReactNode;
  /** The settings as saved: a new one (a save) reads the preview again. */
  saved?: unknown;
  /** Changes with the photos, which save as they upload: the preview is read again. */
  photosKey?: string;
}) {
  const { t } = useT();
  const set = (patch: Partial<OnlineSettings>) => onChange({ ...value, ...patch });
  const here = typeof window !== "undefined" ? window.location.origin : "";
  // The booking address serves the pages, the flow and book.js on its own.
  const origin = bookingOrigin || here;
  const site = slug ? (salonSite ?? (bookingOrigin ? `${bookingOrigin}/${slug}` : `${here}/s/${slug}`)) : "";
  const host = site.replace(/^https?:\/\//, "");
  const brand = value.siteBrandColor ?? DEFAULT_BRAND_COLOR;
  const on = value.websiteEnabled;
  const booking = on && value.onlineBookingEnabled;

  const [picking, setPicking] = useState(false);
  const [ownSite, setOwnSite] = useState(false);
  const [previewing, setPreviewing] = useState(false);

  const draft: PreviewDraft = {
    name: businessName,
    phone: contactPhone,
    headline: value.siteHeadline,
    about: value.siteAbout,
    address: value.siteAddress,
    brandColor: value.siteBrandColor,
    booking: value.onlineBookingEnabled,
    stylistChoice: value.onlineStylistChoice,
  };
  const previewSrc = withAsOrg("/site-preview");

  const chip = (
    <span
      className={
        on && live
          ? "rounded-full bg-tea-green-800 px-2.5 py-0.5 text-xs font-semibold text-tea-green-200"
          : "rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
      }
    >
      {on ? (live ? t("online.live") : t("online.onNotSaved")) : t("online.off")}
    </span>
  );

  // No page, no booking from it.
  const switchWebsite = (next: boolean) =>
    set(next ? { websiteEnabled: true } : { websiteEnabled: false, onlineBookingEnabled: false });

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_316px] lg:items-start xl:gap-8">
      <div className="min-w-0 space-y-5">
        <SettingsSection id="online-booking" title={t("online.yourWebsite")} actions={chip}>
          {!on ? (
            <div className="flex items-center gap-3.5 rounded-[14px] bg-muted/60 px-4 py-3">
              <span className="min-w-0 flex-1">
                <span id="website-switch" className="block font-semibold">
                  {t("online.switchOn")}
                </span>
                {host && <span className="block truncate text-[13px] text-muted-foreground">{host}</span>}
              </span>
              <Switch checked={false} onChange={switchWebsite} labelledBy="website-switch" />
            </div>
          ) : (
            <div className="space-y-4">
              {slug && (
                <div className="space-y-2.5">
                  {live ? (
                    <a
                      href={site}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block break-all font-heading text-lg font-bold text-foreground underline-offset-4 hover:underline md:text-xl"
                    >
                      {host}
                    </a>
                  ) : (
                    <p className="break-all font-heading text-lg font-bold md:text-xl">{host}</p>
                  )}
                  <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                    {live && (
                      <a
                        href={site}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={cn(buttonVariants({ variant: "outline" }), "h-11 gap-1.5 md:h-9")}
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> {t("online.open")}
                      </a>
                    )}
                    <CopyButton value={site} label={t("online.copyLink")} />
                    {booking && <CopyButton value={`${site}/book`} label={t("online.copyBookingLink")} />}
                    <Button type="button" variant="outline" className="h-11 gap-1.5 md:h-9 lg:hidden" onClick={() => setPreviewing(true)}>
                      <Eye className="h-3.5 w-3.5" aria-hidden="true" /> {t("online.preview")}
                    </Button>
                  </div>
                </div>
              )}

              {booking && notReady && (
                <p role="status" className="flex items-start gap-2 text-[13px] font-semibold text-red-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{t("online.notReady")}</span>
                </p>
              )}

              <Rows>
                <Row title={t("online.websiteOn")}>{(id) => <Switch checked onChange={switchWebsite} labelledBy={id} />}</Row>
                {services.length > 0 && (
                  <Row title={t("online.servicesOnPage")} value={siteModesSummary(services, t)} onClick={() => setPicking(true)} />
                )}
                {slug && <Row title={t("online.haveSite")} onClick={() => setOwnSite(true)} />}
              </Rows>
            </div>
          )}
        </SettingsSection>

        {on && (
          <>
            {photosNotice}

            <SettingsSection id="page" title={t("online.looks")}>
              <div className="space-y-4">
                {banner}
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">{t("online.headline")}</span>
                  <Input
                    value={value.siteHeadline}
                    maxLength={SITE_HEADLINE_MAX}
                    placeholder={t("online.headlineExample")}
                    onChange={(e) => set({ siteHeadline: e.target.value })}
                    className="phone:h-11"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-muted-foreground">{t("online.about")}</span>
                  <Textarea
                    value={value.siteAbout}
                    maxLength={SITE_ABOUT_MAX}
                    rows={3}
                    placeholder={t("online.aboutExample")}
                    onChange={(e) => set({ siteAbout: e.target.value })}
                  />
                </label>
                <div className="space-y-2">
                  <span className="block text-xs font-medium text-muted-foreground">{t("online.brand")}</span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    {SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={t("online.brandSwatch", { colour: c })}
                        aria-pressed={brand === c}
                        onClick={() => set({ siteBrandColor: c })}
                        className={cn("h-8 w-8 rounded-full ring-offset-2 phone:h-11 phone:w-11", brand === c && "ring-2 ring-foreground")}
                        style={{ background: c }}
                      />
                    ))}
                    {/* The colour picker behind a pill, which shows the colour once it is one of theirs. */}
                    <label
                      className={cn(
                        "relative inline-flex h-8 cursor-pointer items-center gap-2 rounded-full border-[1.5px] px-3 text-[13px] font-semibold text-primary focus-within:ring-3 focus-within:ring-ring/50 phone:h-11",
                        SWATCHES.includes(brand) ? "border-dashed border-tea-green-500" : "border-foreground"
                      )}
                    >
                      {!SWATCHES.includes(brand) && <span className="h-4 w-4 rounded-full" style={{ background: brand }} aria-hidden="true" />}
                      {t("online.yourOwn")}
                      <input
                        type="color"
                        value={brand}
                        onChange={(e) => set({ siteBrandColor: e.target.value })}
                        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        aria-label={t("online.chooseColour")}
                      />
                    </label>
                  </div>
                </div>
              </div>
            </SettingsSection>

            {work}

            <SettingsSection
              id="rules"
              title={<span id="booking-title">{t("online.booking")}</span>}
              actions={
                <Switch checked={value.onlineBookingEnabled} onChange={(next) => set({ onlineBookingEnabled: next })} labelledBy="booking-title" />
              }
            >
              {value.onlineBookingEnabled ? (
                <Rows>
                  <Row title={t("online.pickWho")}>
                    {(id) => <Switch checked={value.onlineStylistChoice} onChange={(next) => set({ onlineStylistChoice: next })} labelledBy={id} />}
                  </Row>
                  <Row title={t("online.howFar")}>
                    {(id) => (
                      <select
                        aria-labelledby={id}
                        value={value.onlineMaxDaysAhead}
                        onChange={(e) => set({ onlineMaxDaysAhead: Number(e.target.value) })}
                        className="h-9 rounded-lg border-[1.5px] bg-background px-2 text-sm font-semibold phone:h-11 phone:text-base"
                      >
                        {(AHEAD_CHOICES.includes(value.onlineMaxDaysAhead) ? AHEAD_CHOICES : [...AHEAD_CHOICES, value.onlineMaxDaysAhead]).map(
                          (days) => (
                            <option key={days} value={days}>
                              {aheadLabel(days, t)}
                            </option>
                          )
                        )}
                      </select>
                    )}
                  </Row>
                </Rows>
              ) : (
                <p className="-mt-1 text-[13px] text-muted-foreground">{t("online.bookingOff")}</p>
              )}
            </SettingsSection>

            <PageChat
              chatbotEnabled={chatbotEnabled}
              value={value.siteChatSiteId}
              onChange={(siteChatSiteId) => set({ siteChatSiteId })}
              businessName={businessName}
              brand={brand}
              pageUrl={site}
              headline={value.siteHeadline}
            />
          </>
        )}
      </div>

      {/* Beside the settings on a wide screen, as a client's phone shows it. */}
      <aside aria-label={t("online.preview")} className="sticky top-4 hidden lg:block">
        <div className={cn("rounded-[34px] bg-tea-green-100 p-2 shadow-[0_18px_40px_-20px_rgb(45_51_26/0.6)]", !on && "opacity-55")}>
          <PreviewFrame src={previewSrc} draft={draft} saved={saved} photosKey={photosKey} scaled title={t("online.previewTitle")} />
        </div>
      </aside>

      {/* A narrower screen: the same, full size, behind the Preview button. */}
      <Dialog open={previewing} onOpenChange={setPreviewing}>
        <DialogContent className={cn("flex h-[min(844px,90vh)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[420px]", PHONE_FULL_SCREEN, "phone:overflow-hidden phone:pb-0")}>
          <DialogHeader className="border-b px-5 py-3.5 pr-14">
            <DialogTitle className="font-heading text-base font-semibold">{t("online.preview")}</DialogTitle>
          </DialogHeader>
          <div className="min-h-0 flex-1">
            {previewing && <PreviewFrame src={previewSrc} draft={draft} saved={saved} photosKey={photosKey} scaled={false} title={t("online.previewTitle")} />}
          </div>
        </DialogContent>
      </Dialog>

      <SiteServicesPicker open={picking} onOpenChange={setPicking} services={services} onDone={onSiteModes} />
      {slug && <OwnSiteBooking open={ownSite} onOpenChange={setOwnSite} origin={origin} slug={slug} bookingLink={`${site}/book`} />}
    </div>
  );
}
