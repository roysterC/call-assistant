"use client";

import { PlanBilling } from "@/components/settings/plan-billing";
import { bookingReadiness } from "@/lib/booking/readiness";
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Input } from "@/components/ui/input";
import type { TextsStatus } from "@/lib/sms-sender";
import { apiFetch } from "@/lib/api-fetch";
import { PageHeader } from "@/components/ui/page-header";
import { SaveBar, useLeaveGuard } from "@/components/ui/unsaved-changes";
import { LoadError } from "@/components/ui/load-error";
import { OpeningHoursEditor, hoursProblem, hoursSet } from "@/components/settings/opening-hours-editor";
import { AddressFields } from "@/components/settings/address-fields";
import { addressProblem, formatAddress, parseAddress, type SalonAddress } from "@/lib/salon-address";
import { ServicesEditor } from "@/components/settings/services-editor";
import { addImported, EMPTY_CATALOGUE, isNewId, servicesOf, withSiteModes, type Catalogue } from "@/lib/catalogue";
import { nextGroupColour } from "@/lib/colour";
import { StylistsEditor } from "@/components/settings/stylists-editor";
import { ServicesImport } from "@/components/settings/services-import";
import type { DayHours } from "@/lib/business-hours";
import type { SalonService, Stylist } from "@/lib/salon-config";
import type { MemberAccess } from "@/lib/member-access";
import { useMe, ME_CHANGED } from "@/components/providers/me-provider";
import { STAFF_KINDS, STAFF_WORDS, staffKindOf, staffWordsOf } from "@/lib/staff-word";
import { useLanguage, useT } from "@/components/providers/language-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { SettingsSection } from "@/components/settings/settings-section";
import { ChatsTab, type PhoneNumber } from "@/components/settings/chats-tab";
import { TeamLogins } from "@/components/settings/team-logins";
import { BannerField, PhotosNotice, ProfileField, photosKeyOf, WithSitePhotos, WorkPhotosSection, type SitePhotosStore } from "@/components/settings/site-photos";
import { pageIsUp } from "@/lib/online-booking/page-up";
import { cn } from "@/lib/utils";
import type { MessageKey } from "@/lib/i18n";
import { settingsTabs, setupSteps, tabFromHash, type SettingsTab, type SetupStep } from "@/lib/settings-tabs";
import { VOICE_CHANNEL } from "@/lib/phone-channels";
import {
  OnlineBookingSettings,
  onlineSettingsFrom,
  type OnlineSettings,
} from "@/components/settings/online-booking-settings";
import { DepositsSettings } from "@/components/settings/deposits-settings";
import { parseDepositSettings, type DepositSettings } from "@/lib/deposits/rules";
import { Loading, Skeleton, SkeletonChips, SkeletonTitle } from "@/components/ui/skeleton";

interface Settings {
  businessName: string;
  contactPhone: string | null;
  /** What the salon calls its team: a key of STAFF_WORDS (staff-word.ts). */
  staffWord: string;
  timezone: string;
  businessHours: DayHours[];
  /** The price list: its categories and services, by id (src/lib/catalogue.ts). */
  catalogue: Catalogue;
  /** Made from the catalogue, as everything that books reads it. */
  services: SalonService[];
  teamMembers: Stylist[];
  chatbotEnabled: boolean;
  whatsappEnabled: boolean;
  voiceEnabled: boolean;
  /**
   * Whether the salon's settings loaded. The diary is every salon's (the base
   * plan), so this is false only when there are no settings to show the
   * diary's tabs and checklist for.
   */
  hasDiary: boolean;
  /** WhatsApp, Instagram and Messenger book into the diary (chat-booking.ts). */
  chatBookingEnabled: boolean;
  instagramEnabled: boolean;
  instagramBusinessId: string | null;
  facebookEnabled: boolean;
  facebookPageId: string | null;
  /** "native" (our own diary) or "google". */
  diaryProvider?: string;
  /** The salon's own answers to common questions, for the bots. */
  salonFaq: string;
  /** Texts to clients due back for a service (src/lib/rebook.ts). */
  rebookTextsEnabled: boolean;
  /** Where a rebooking text's link opens the chat, if not WhatsApp. */
  instagramUsername: string | null;
  /** The salon's website and online booking (src/lib/online-booking). */
  online: OnlineSettings;
  /** What it asks for ahead of a visit (src/lib/deposits). */
  deposits: DepositSettings;
}

/** The fields this page edits and saves: what "unsaved changes" compares. */
type Editable = Pick<
  Settings,
  | "businessName"
  | "contactPhone"
  | "staffWord"
  | "timezone"
  | "businessHours"
  | "catalogue"
  | "teamMembers"
  | "salonFaq"
  | "rebookTextsEnabled"
  | "online"
  | "deposits"
>;

function editable(s: Settings): Editable {
  return {
    businessName: s.businessName,
    contactPhone: s.contactPhone,
    staffWord: s.staffWord,
    timezone: s.timezone,
    businessHours: s.businessHours,
    catalogue: s.catalogue,
    teamMembers: s.teamMembers,
    salonFaq: s.salonFaq,
    rebookTextsEnabled: s.rebookTextsEnabled,
    online: s.online,
    deposits: s.deposits,
  };
}

/** The settings with a new price list, and the services made from it. */
function withCatalogue(s: Settings, catalogue: Catalogue): Settings {
  return { ...s, catalogue, services: servicesOf(catalogue) };
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  // Members see the settings but cannot change them; the API refuses them
  // too. Locked until the role has loaded, so nobody edits what they cannot
  // save.
  const me = useMe();
  const { t } = useT();
  const { lang } = useLanguage();
  const canEdit = me !== null && me.role !== "member";

  // Each team member's sign-in, by id (owners only: theirs to see). Read
  // again after a save, which may have sent invitations.
  const [access, setAccess] = useState<Record<string, MemberAccess> | null>(null);
  const loadAccess = useCallback(async () => {
    try {
      const r = await apiFetch("/api/team-logins");
      const d = r.ok ? ((await r.json()) as { access?: Record<string, MemberAccess> }) : null;
      if (d?.access) setAccess(d.access);
    } catch {
      // Shown without sign-ins; nothing else depends on it.
    }
  }, []);
  useEffect(() => {
    if (!canEdit) return;
    void loadAccess();
  }, [canEdit, loadAccess]);

  // A member of staff's own place on the team: theirs to change and save.
  const [selfId, setSelfId] = useState<string | null>(null);
  useEffect(() => {
    if (me === null || canEdit) return;
    apiFetch("/api/team/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setSelfId(d?.technicianId ?? null))
      .catch(() => {});
  }, [me, canEdit]);

  /** Their own details, saved from their window: the team as stored comes back. */
  async function saveSelf(person: Stylist): Promise<boolean> {
    try {
      const res = await apiFetch("/api/team/me", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(person),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(d.error || t("settings.saveFailed"));
        return false;
      }
      const team = d.team as Stylist[];
      setSettings((cur) => (cur ? { ...cur, teamMembers: team } : cur));
      setSaved((cur) => (cur ? { ...cur, teamMembers: team } : cur));
      notify(t("sty.savedMine"), "success");
      return true;
    } catch {
      notify(t("common.offline"));
      return false;
    }
  }

  /** A team member's invitation again: by email, or a link to pass on (returned). */
  async function inviteAgain(id: string, delivery: "email" | "link"): Promise<string | null | false> {
    try {
      const res = await apiFetch(`/api/team-logins/members/${encodeURIComponent(id)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ delivery, language: lang }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(
          d.code === "taken" ? t("sty.access.taken")
          : d.code === "send" ? t("logins.sendFailed")
          : res.status === 429 ? t("common.tooMany")
          : d.error || t("logins.failed")
        );
        return false;
      }
      void loadAccess();
      if (d.link) return d.link as string;
      notify(t("sty.access.sentAgain"), "success");
      return null;
    } catch {
      notify(t("common.offline"));
      return false;
    }
  }
  const [whatsappNumbers, setWhatsappNumbers] = useState<PhoneNumber[]>([]);
  const [voiceNumbers, setVoiceNumbers] = useState<PhoneNumber[]>([]);
  const [loading, setLoading] = useState(true);
  // The settings could not be read: shown as an error, never as an empty
  // salon that a Save would write over the real one.
  const [loadFailed, setLoadFailed] = useState(false);
  // Bumped by Try again.
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  // What was last loaded or saved: the page has unsaved changes while what is
  // on screen differs from it (see the save bar and the leave guard below).
  const [saved, setSaved] = useState<Editable | null>(null);
  // What a save did, as a snack bar. It used to say nothing either way, which
  // is how a contact number that never saved went unnoticed.
  const { notify } = useDialogs();
  // The salon's web address, /s/<slug>.
  const [slug, setSlug] = useState<string | null>(null);
  // Where salons' pages are given out, when that is not this app's address.
  const [bookingOrigin, setBookingOrigin] = useState<string | null>(null);
  const [salonSite, setSalonSite] = useState<string | null>(null);
  // Whether this server can take deposits at all (src/lib/deposits/available.ts).
  const [takesDeposits, setTakesDeposits] = useState(false);
  // Whether the salon's texts can go, and from whom (sms-sender.ts).
  const [texts, setTexts] = useState<TextsStatus | null>(null);
  // Which AI tools work now (src/lib/plan.ts): what the chats say they do.
  const [aiOn, setAiOn] = useState<{ chatReplies: boolean; chatBooking: boolean }>({ chatReplies: true, chatBooking: true });

  useEffect(() => {
    async function fetchAll() {
      setLoading(true);
      setLoadFailed(false);
      try {
        const res = await apiFetch("/api/settings");
        if (!res.ok) throw new Error(`settings ${res.status}`);
        const data = await res.json();
        const s: Settings = {
          businessName: data.settings?.businessName || "",
          contactPhone: data.settings?.contactPhone ?? null,
          staffWord: staffKindOf(data.settings?.staffWord),
          timezone: data.settings?.timezone || "Europe/London",
          businessHours: data.settings?.businessHours || [],
          catalogue: data.settings?.catalogue ?? EMPTY_CATALOGUE,
          services: servicesOf(data.settings?.catalogue ?? EMPTY_CATALOGUE),
          teamMembers: data.settings?.teamMembers || [],
          chatbotEnabled: !!data.settings?.chatbotEnabled,
          whatsappEnabled: !!data.settings?.whatsappEnabled,
          voiceEnabled: !!data.settings?.voiceEnabled,
          hasDiary: Boolean(data.settings),
          diaryProvider: data.settings?.diaryProvider ?? "native",
          chatBookingEnabled: !!data.settings?.chatBookingEnabled,
          instagramEnabled: !!data.settings?.instagramEnabled,
          instagramBusinessId: data.settings?.instagramBusinessId ?? null,
          facebookEnabled: !!data.settings?.facebookEnabled,
          facebookPageId: data.settings?.facebookPageId ?? null,
          salonFaq: data.settings?.salonFaq ?? "",
          rebookTextsEnabled: !!data.settings?.rebookTextsEnabled,
          instagramUsername: data.settings?.instagramUsername ?? null,
          online: onlineSettingsFrom(data.settings),
          deposits: parseDepositSettings(data.settings),
        };
        setTakesDeposits(Boolean(data.depositsAvailable));
        setSlug(data.organizationSlug ?? null);
        setBookingOrigin(data.bookingOrigin ?? null);
        setSalonSite(data.salonSite ?? null);
        setTexts(data.texts ?? null);
        if (data.plan?.addonActive) {
          setAiOn({ chatReplies: Boolean(data.plan.addonActive.chatReplies), chatBooking: Boolean(data.plan.addonActive.chatBooking) });
        }
        setSettings(s);
        setSaved(editable(s));

        // Parallel phone-number fetches (only for enabled features)
        const fetches: Promise<void>[] = [];
        if (s.whatsappEnabled) {
          fetches.push(
            apiFetch("/api/phone-numbers?channel=whatsapp")
              .then((r) => r.json())
              .then((d) => setWhatsappNumbers(d.phoneNumbers || []))
              .catch(() => setWhatsappNumbers([])),
          );
        }
        if (s.voiceEnabled) {
          fetches.push(
            apiFetch(`/api/phone-numbers?channel=${VOICE_CHANNEL}`)
              .then((r) => r.json())
              .then((d) => setVoiceNumbers(d.phoneNumbers || []))
              .catch(() => setVoiceNumbers([])),
          );
        }
        await Promise.allSettled(fetches);
      } catch (error) {
        console.error("Failed to fetch settings:", error);
        setLoadFailed(true);
      } finally {
        setLoading(false);
      }
    }
    fetchAll();
  }, [attempt]);

  // The address as its boxes have it, while they are typed in: the settings
  // hold it as the one line that is stored, which would drop a half-typed
  // word's space. Used only while it still says the same as that line, so
  // Discard and a save show what is stored.
  const [typedAddress, setTypedAddress] = useState<SalonAddress | null>(null);
  const storedAddress = settings?.online.siteAddress ?? "";
  const address = typedAddress && formatAddress(typedAddress) === storedAddress ? typedAddress : parseAddress(storedAddress);
  // Only an address they have changed can hold a save back: one stored
  // before it was checked never stops them saving something else.
  const addressWrong = saved && storedAddress !== saved.online.siteAddress ? addressProblem(address) : null;
  // Whether they have moved on from its boxes: only then is it said.
  const [addressLeft, setAddressLeft] = useState(false);

  // The settings on screen now: a save that ends with them changed since
  // (an Undo pressed while it ran) has not saved everything.
  const onScreen = useRef(settings);
  useEffect(() => {
    onScreen.current = settings;
  });

  /** Whether it saved: a page is only left after a save that worked. */
  async function handleSave(): Promise<boolean> {
    if (!settings) return false;
    // The same checks that hold the save bar's Save back, for a save from
    // the leave guard too: an impossible day is never stored.
    if (!settings.businessName.trim()) {
      notify(t("settings.problem.name"));
      return false;
    }
    if (addressWrong) {
      setAddressLeft(true);
      notify(t(`settings.address.problem.${addressWrong}`));
      return false;
    }
    const wrongDay = settings.hasDiary ? hoursProblem(settings.businessHours) : null;
    if (wrongDay !== null) {
      notify(t("settings.problem.hours", { day: t(`day.${wrongDay}` as MessageKey) }));
      return false;
    }
    setSaving(true);
    try {
      // Only send the fields the settings page actually edits. The API
      // strips super-admin-only fields anyway, but being explicit here
      // avoids round-tripping stale flag state.
      const res = await apiFetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          businessName: settings.businessName,
          contactPhone: settings.contactPhone,
          staffWord: settings.staffWord,
          timezone: settings.timezone,
          businessHours: settings.businessHours,
          // The price list, onto its tables; new rows' ids come back.
          catalogue: settings.catalogue,
          teamMembers: settings.teamMembers,
          // The language anyone newly on the team is invited in: this screen's.
          inviteLanguage: lang,
          salonFaq: settings.salonFaq,
          rebookTextsEnabled: settings.rebookTextsEnabled,
          ...settings.online,
          ...settings.deposits,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // Someone on the team without an email: said with their name, in this language.
        if (data.code === "teamEmail" || data.code === "teamEmailBad" || data.code === "teamEmailTwice") {
          notify(t(`sty.err.${data.code}` as MessageKey, { name: data.name || t("sty.newPerson") }));
          return false;
        }
        if (data.code === "lastOwner") {
          notify(t("sty.err.lastOwner"));
          return false;
        }
        notify(data.error || t("settings.saveFailed"));
        return false;
      }
      // Show what was stored, e.g. the contact number as texts will print it.
      const stored = {
        ...settings,
        contactPhone: data.settings?.contactPhone ?? null,
        staffWord: staffKindOf(data.settings?.staffWord),
        salonFaq: data.settings?.salonFaq ?? "",
        // As stored: rows left without a name dropped, new ones with their ids.
        catalogue: (data.settings?.catalogue as Catalogue | undefined) ?? settings.catalogue,
        services: servicesOf((data.settings?.catalogue as Catalogue | undefined) ?? settings.catalogue),
        // As stored: blank text cleared, the colour checked.
        online: onlineSettingsFrom(data.settings),
        deposits: parseDepositSettings(data.settings),
        // As stored, with ids for anyone new: their sign-in is shown by id.
        teamMembers: (data.settings?.teamMembers as Stylist[] | undefined) ?? settings.teamMembers,
      };
      // Shown as stored, unless something changed while it saved (an Undo):
      // that stays on screen, as a change still to save.
      setSettings((cur) => (cur === settings ? stored : cur));
      setSaved(editable(stored));
      const changedSince = onScreen.current !== settings;
      // The word for the team shows on every screen: have them read it again.
      // So does what they may do: an owner who made themselves Staff.
      if (stored.staffWord !== staffKindOf(me?.staffWord) || settings.teamMembers.some((s) => s.id && saved?.teamMembers.find((x) => x.id === s.id)?.access !== s.access)) window.dispatchEvent(new Event(ME_CHANGED));
      // Invitations the save sent, and any that could not go.
      const invites = (data.invites ?? []) as Array<{ name: string; email: string; outcome: string }>;
      const sent = invites.filter((i) => i.outcome === "sent");
      const taken = invites.find((i) => i.outcome === "taken");
      const failed = invites.find((i) => i.outcome === "send");
      if (taken) notify(t("sty.access.takenSave", { name: taken.name, email: taken.email }));
      else if (failed) notify(t("sty.access.failedSave", { name: failed.name }));
      else if (sent.length === 1) notify(t("sty.access.sentSave", { name: sent[0].name, email: sent[0].email }), "success");
      else if (sent.length > 1) notify(t("sty.access.sentSaveN", { n: sent.length }), "success");
      else notify(t("settings.saved"), "success");
      if (canEdit) void loadAccess();
      // Not everything on screen is saved: the leave guard asks again.
      return !changedSince;
    } catch (error) {
      console.error("Failed to save settings:", error);
      notify(t("settings.offline"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Hooks before the early return below, so they run on every render.
  const dirty = Boolean(canEdit && settings && saved && JSON.stringify(editable(settings)) !== JSON.stringify(saved));
  const discard = () => {
    if (settings && saved) setSettings({ ...settings, ...saved });
  };
  const { dialog: leaveGuard } = useLeaveGuard({ dirty, save: handleSave, discard });

  // Which tab is open: kept in the address (#services), so a reload or a
  // link (Getting started's #team) opens the right one.
  const [hash, setHash] = useState(() => (typeof window === "undefined" ? "" : window.location.hash));
  useEffect(() => {
    const follow = () => setHash(window.location.hash);
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  if (loadFailed && !settings) {
    return (
      <div className="mx-auto max-w-4xl space-y-5">
        <PageHeader title={t("settings.title")} />
        <LoadError
          title={t("settings.loadFailed")}
          hint={t("settings.loadFailedHint")}
          retried={attempt > 0}
          onRetry={() => setAttempt((n) => n + 1)}
        />
      </div>
    );
  }

  if (loading || !settings) {
    return (
      // The page as it will be: title, the tabs, then a section or two.
      <Loading label={t("settings.loading")} className="mx-auto flex max-w-4xl flex-col gap-5">
        <SkeletonTitle />
        <SkeletonChips count={4} />
        <Skeleton className="h-48 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </Loading>
    );
  }

  const readiness = bookingReadiness({
    services: settings.services,
    teamMembers: settings.teamMembers,
    businessHours: settings.businessHours,
    diaryProvider: settings.diaryProvider,
    staff: staffWordsOf(me?.staffWord),
  });
  const usesGoogle = settings.diaryProvider === "google";

  // Settings › Team's people, with the owner's photos: each person's for the website, and their picture.
  const teamSection = (photos: SitePhotosStore | null) => (
    <SettingsSection
      id="people"
      title={t("settings.team.title")}
      description={usesGoogle ? t("settings.team.descriptionGoogle") : t("settings.team.description")}
      attention={needs("team")}
    >
      <StylistsEditor
        value={settings.teamMembers}
        services={settings.services}
        businessHours={settings.businessHours}
        usesGoogle={usesGoogle}
        readOnly={!canEdit}
        access={canEdit ? (access ?? {}) : null}
        onInviteAgain={inviteAgain}
        onChange={(teamMembers) => setSettings((cur) => (cur ? { ...cur, teamMembers } : cur))}
        updateTeam={(change) => setSettings((cur) => (cur ? { ...cur, teamMembers: change(cur.teamMembers) } : cur))}
        photos={photos}
        selfId={canEdit ? null : selfId}
        onSaveSelf={saveSelf}
      />
    </SettingsSection>
  );

  // Settings › Website & booking, with the owner's photos when there are any to show.
  const onlineTab = (photos: SitePhotosStore | null) => (
    <OnlineBookingSettings
      value={settings.online}
      onChange={(online) => setSettings({ ...settings, online })}
      slug={slug}
      bookingOrigin={bookingOrigin}
      salonSite={salonSite}
      live={pageIsUp(saved?.online)}
      services={settings.services}
      onSiteModes={(modes) => setSettings((cur) => (cur ? withCatalogue(cur, withSiteModes(cur.catalogue, modes)) : cur))}
      notReady={!readiness.ready}
      chatbotEnabled={settings.chatbotEnabled}
      businessName={settings.businessName}
      contactPhone={settings.contactPhone ?? ""}
      saved={saved}
      photosKey={photos?.photos ? photosKeyOf(photos.photos) : ""}
      photosNotice={photos && <PhotosNotice store={photos} />}
      banner={photos && <BannerField store={photos} />}
      profile={photos && <ProfileField store={photos} />}
      work={
        photos && (
          <WorkPhotosSection
            store={photos}
            // Saved ones only: a photo is tagged with its category's id.
            categories={settings.catalogue.categories
              .filter((c) => !isNewId(c.id) && settings.catalogue.services.some((s) => s.categoryId === c.id))
              .map((c) => c.name)}
          />
        )
      }
    />
  );

  // The tabs, and the one open.
  const tabs = settingsTabs({ hasDiary: settings.hasDiary, canEdit, deposits: takesDeposits });
  const tab = tabFromHash(hash, tabs);
  const choose = (next: SettingsTab, anchor?: string) => {
    setHash(`#${next}`);
    window.history.replaceState(null, "", `#${next}`);
    if (anchor)
      requestAnimationFrame(() => {
        const at = document.getElementById(anchor);
        at?.scrollIntoView({ behavior: "smooth", block: "start" });
        // To the field that needs fixing (else the section's first), not just near it.
        (at?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? at?.querySelector<HTMLElement>("input, select, button"))?.focus({ preventScroll: true });
      });
  };

  // What setup still needs before anything can be booked: the same three
  // checks as bookingReadiness, as steps, each pointing at its tab.
  const steps = setupSteps({
    serviceCount: settings.services.length,
    teamReady: usesGoogle ? settings.teamMembers.some((s) => s.googleCalendarId) : settings.teamMembers.length > 0,
    // Only hours that make sense: a day closing before it opens is not done.
    hoursOpen: hoursSet(settings.businessHours),
    staffPlural: staffWordsOf(me?.staffWord).many,
  });
  // An owner's to-do: a team member is told setup is not finished instead.
  const todo = canEdit && settings.hasDiary && !readiness.ready ? steps.filter((s) => !s.done) : [];
  const memberWaiting = !canEdit && settings.hasDiary && !readiness.ready;

  // What stops a save: no name, half an address, or a day closing before it
  // opens. Said in the save bar, which takes them to it.
  const badDay = settings.hasDiary ? hoursProblem(settings.businessHours) : null;
  const nameMissing = !settings.businessName.trim();
  const problem = nameMissing
    ? { text: t("settings.problem.name"), go: () => choose("salon", "details") }
    : addressWrong && addressLeft
      ? { text: t(`settings.address.problem.${addressWrong}`), go: () => choose("salon", "details") }
      : badDay !== null
        ? { text: t("settings.problem.hours", { day: t(`day.${badDay}` as MessageKey) }), go: () => choose("salon", "hours") }
        : null;
  const needs = (tb: SettingsTab) => todo.some((s) => s.tab === tb);
  const counts: Partial<Record<SettingsTab, number>> = settings.hasDiary
    ? { services: settings.services.length, team: settings.teamMembers.length }
    : {};

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-24">
      <PageHeader
        title={t("settings.title")}
        actions={
          me?.role === "member" ? (
            <span className="text-sm text-muted-foreground">
              {t("settings.ownerOnly")}
            </span>
          ) : undefined
        }
      />

      {/* What the diary still needs before the phone and chats can book,
          worked out from what is on screen, so it clears as they fill it in
          (booking/readiness.ts). Above the tabs, so it is seen on any of them. */}
      {memberWaiting && (
        <p className="rounded-xl bg-card px-4 py-3 text-sm shadow-surface ring-1 ring-border">
          {t("settings.setup.member")}
        </p>
      )}
      {todo.length > 0 && (
        <SetupProgress
          steps={steps}
          next={todo[0]}
          takesMessages={settings.voiceEnabled || settings.chatBookingEnabled}
          onGo={(s) => choose(s.tab, s.anchor)}
        />
      )}

      {/* On a phone the bar scrolls sideways: a fade at its edge says more tabs are there. */}
      <div className="relative phone:after:pointer-events-none phone:after:absolute phone:after:inset-y-0 phone:after:right-0 phone:after:w-8 phone:after:bg-gradient-to-l phone:after:from-background phone:after:to-transparent">
        <div
          role="tablist"
          aria-label={t("settings.tabsLabel")}
          // Scrolls sideways on a phone, never up and down: the line under the
          // tabs is drawn inside the bar (an inset shadow) rather than as a
          // border the tabs overlap, which overflowed by a pixel and gave the
          // bar a vertical scrollbar. The scrollbar itself is hidden; a swipe
          // still scrolls it.
          className="-mx-1 flex gap-1 overflow-x-auto overflow-y-hidden px-1 shadow-[inset_0_-1px_0_var(--color-border)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          onKeyDown={(e) => {
            if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            const i = e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : tabs.indexOf(tab) + (e.key === "ArrowRight" ? 1 : -1);
            const next = tabs[(i + tabs.length) % tabs.length];
            choose(next);
            document.getElementById(`tab-${next}`)?.focus();
          }}
        >
          {tabs.map((tb) => (
            <button
              key={tb}
              type="button"
              role="tab"
              id={`tab-${tb}`}
              // The open tab in view on a phone, where the bar scrolls sideways
              // (opened from a link to #plan, say).
              ref={tb === tab ? (el) => el?.scrollIntoView({ block: "nearest", inline: "nearest" }) : undefined}
              aria-selected={tb === tab}
              aria-controls={`panel-${tb}`}
              tabIndex={tb === tab ? 0 : -1}
              onClick={() => choose(tb)}
              className={cn(
                "inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-4 text-sm transition-colors",
                tb === tab
                  ? "border-primary font-semibold text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground"
              )}
            >
              {t(`settings.tab.${tb}`)}
              {needs(tb) ? (
                <span className="h-2 w-2 rounded-full bg-primary">
                  <span className="sr-only">{t("settings.needsDoing")}</span>
                </span>
              ) : counts[tb] !== undefined ? (
                <span className="rounded-full bg-muted px-1.5 text-xs font-medium text-muted-foreground">{counts[tb]}</span>
              ) : null}
            </button>
          ))}
        </div>
      </div>

      {/* Everything a save changes. Disabled as one, so a member sees the
          salon's setup but no control in it works; the price list and the
          team are read-only by themselves instead, so their drawers still
          open to be read. */}
      <fieldset disabled={!canEdit && tab !== "services" && tab !== "team"} className="min-w-0">
        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="space-y-5">
          {tab === "salon" && (
            // Side by side once each has room for a day's two times, whatever
            // the menu beside the page leaves.
            <div className="@container">
              <div className="grid items-start gap-5 @[51rem]:grid-cols-2">
                <SettingsSection
                  id="details"
                  title={t("settings.details.title")}
                >
                  <div className="space-y-4">
                    <label className="block space-y-1.5">
                      <span className="block text-sm font-medium">{t("settings.details.name")}</span>
                      <Input
                        value={settings.businessName}
                        required
                        aria-invalid={nameMissing || undefined}
                        aria-describedby={nameMissing ? "name-missing" : undefined}
                        className="phone:h-11"
                        onChange={(e) => setSettings({ ...settings, businessName: e.target.value })}
                      />
                      {nameMissing && (
                        <span id="name-missing" className="block text-xs font-semibold text-red-700">
                          {t("settings.problem.name")}
                        </span>
                      )}
                    </label>
                    {/* On the salon's website (Website & booking), saved with its settings. */}
                    <AddressFields
                      value={address}
                      problem={addressLeft ? addressWrong : null}
                      onChange={(next) => {
                        setTypedAddress(next);
                        setAddressLeft(false);
                        setSettings({ ...settings, online: { ...settings.online, siteAddress: formatAddress(next) } });
                      }}
                      onLeave={() => setAddressLeft(true)}
                    />
                    {/* Texts go out from a one-way sender, so without this a client
                        who cannot make their appointment has no way to tell you. */}
                    <label className="block space-y-1.5">
                      <span className="block text-sm font-medium">{t("settings.details.phone")}</span>
                      <Input
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={settings.contactPhone ?? ""}
                        placeholder={t("settings.details.phonePlaceholder")}
                        className="phone:h-11"
                        onChange={(e) => setSettings({ ...settings, contactPhone: e.target.value })}
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="block text-sm font-medium">{t("settings.details.staffWord")}</span>
                      <span className="relative block">
                        <select
                          value={settings.staffWord}
                          onChange={(e) => setSettings({ ...settings, staffWord: e.target.value })}
                          className="h-8 w-full appearance-none rounded-lg border border-input bg-card pl-2.5 pr-8 text-sm shadow-[0_1px_2px_0_rgb(45_51_26/0.05)] outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:bg-muted disabled:opacity-50 phone:h-11 phone:text-base"
                        >
                          {STAFF_KINDS.map((k) => (
                            <option key={k} value={k}>
                              {lang === "vi" ? `${STAFF_WORDS[k].vi} (${STAFF_WORDS[k].one})` : STAFF_WORDS[k].many[0].toUpperCase() + STAFF_WORDS[k].many.slice(1)}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                      </span>
                    </label>
                  </div>
                </SettingsSection>

                {/* Hours, services and who can be booked all feed the same place:
                    the availability rules enforce them, and the receptionist's
                    instructions are written from them, so what it says and what
                    it will do cannot drift apart. */}
                {settings.hasDiary && (
                  <SettingsSection
                    id="hours"
                    title={t("settings.hours.title")}
                    attention={needs("salon")}
                  >
                    <OpeningHoursEditor
                      value={settings.businessHours}
                      onChange={(businessHours) => setSettings({ ...settings, businessHours })}
                    />
                  </SettingsSection>
                )}
              </div>
            </div>
          )}

          {tab === "services" && (
            <SettingsSection
              id="services"
              title={t("settings.prices.title")}
              attention={needs("services")}
            >
              <ServicesEditor
                value={settings.catalogue}
                // On the latest settings, not this render's: an Undo pressed after
                // other changes (or from another tab) keeps them.
                onChange={(catalogue) => setSettings((cur) => (cur ? withCatalogue(cur, catalogue) : cur))}
                update={(change) => setSettings((cur) => (cur ? withCatalogue(cur, change(cur.catalogue)) : cur))}
                rebook={settings.rebookTextsEnabled}
                deposits={takesDeposits && settings.deposits.depositsEnabled}
                readOnly={!canEdit}
                importer={
                  <ServicesImport
                    short
                    services={settings.services}
                    onApply={(services) =>
                      setSettings((cur) => (cur ? withCatalogue(cur, addImported(cur.catalogue, services, nextGroupColour)) : cur))
                    }
                    className="h-11 w-full rounded-xl text-sm font-semibold"
                  />
                }
              />
            </SettingsSection>
          )}

          {tab === "team" && (
            <>
              {/* Each person's photo and bio for the website are in their
                  edit, for the owner: the photos load with the tab. */}
              {settings.hasDiary &&
                (canEdit || selfId ? <WithSitePhotos>{(store) => teamSection(store)}</WithSitePhotos> : teamSection(null))}

              {/* Logins that belong to nobody on the team (from before logins
                  went with the team): shown only while there are any. */}
              {canEdit && <TeamLogins salon={settings.businessName || t("settings.yourSalon")} />}
            </>
          )}

          {/* The salon's website and online booking (src/lib/online-booking):
              the salon's own choice, like rebooking texts. Its photos are the
              owner's alone, and save as they upload. */}
          {tab === "online" &&
            (canEdit ? <WithSitePhotos>{(store) => onlineTab(store)}</WithSitePhotos> : onlineTab(null))}

          {/* What it asks for ahead of a visit (src/lib/deposits). */}
          {tab === "deposits" && (
            <DepositsSettings
              value={settings.deposits}
              onChange={(deposits) => setSettings((cur) => (cur ? { ...cur, deposits } : cur))}
              catalogue={settings.catalogue}
              onServiceRule={(id, depositRule) =>
                setSettings((cur) =>
                  cur
                    ? withCatalogue(cur, {
                        ...cur.catalogue,
                        services: cur.catalogue.services.map((s) => (s.id === id ? { ...s, depositRule, depositFixedMinor: null } : s)),
                      })
                    : cur
                )
              }
            />
          )}

          {/* What the salon pays, and its AI tools (src/lib/plan.ts). */}
          {tab === "plan" && <PlanBilling />}

          {tab === "chats" && (
            <ChatsTab
              settings={settings}
              onChange={(patch) => setSettings({ ...settings, ...patch })}
              whatsappNumbers={whatsappNumbers}
              voiceNumbers={voiceNumbers}
              texts={texts}
              aiOn={aiOn}
              diaryReady={readiness.ready}
              choose={choose}
            />
          )}
        </div>
      </fieldset>

      {/* Comes up once something is changed; see unsaved-changes.tsx. One
          save for every tab, so a change on one is kept while looking at another. */}
      {canEdit && <SaveBar dirty={dirty} saving={saving} onSave={() => void handleSave()} onDiscard={discard} problem={problem} />}
      {leaveGuard}
    </div>
  );
}

/**
 * How far setup has got, above the tabs until bookings can be taken, with
 * the next thing to do: one click opens its tab at the right section.
 */
function SetupProgress({
  steps,
  next,
  takesMessages,
  onGo,
}: {
  steps: SetupStep[];
  next: SetupStep;
  takesMessages: boolean;
  onGo: (step: SetupStep) => void;
}) {
  const { t } = useT();
  const done = steps.filter((s) => s.done).length;
  return (
    // Not a live region: it changes as fields are typed in, and would talk over them.
    <div className="space-y-2 rounded-xl bg-card px-4 py-2.5 shadow-surface ring-2 ring-primary/60 md:py-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span className="font-medium">{done >= steps.length - 1 ? t("settings.setup.almost") : t("settings.setup.start")}</span>
        <span aria-hidden="true" className="h-1.5 w-32 overflow-hidden rounded-full bg-muted phone:hidden">
          <span className="block h-full rounded-full bg-primary" style={{ width: `${(done / steps.length) * 100}%` }} />
        </span>
        <span className="text-sm text-muted-foreground">
          {t("settings.setup.done", { done, total: steps.length })}
        </span>
        <button
          type="button"
          onClick={() => onGo(next)}
          className="ml-auto inline-flex items-center text-sm font-semibold text-primary underline-offset-4 hover:underline phone:min-h-11"
        >
          {t(`settings.step.${next.key}`)} →
        </button>
      </div>
      {takesMessages && (
        <p className="text-xs text-muted-foreground phone:hidden">{t("settings.setup.messages")}</p>
      )}
    </div>
  );
}
