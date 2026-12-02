"use client";

import { MessageCircle, MessageSquareText, Phone, Camera, Send, Globe } from "lucide-react";
import type { TextsStatus } from "@/lib/sms-sender";
import { Textarea } from "@/components/ui/textarea";
import { SettingsSection } from "@/components/settings/settings-section";
import { SALON_FAQ_MAX } from "@/lib/salon-knowledge";
import type { SalonService } from "@/lib/salon-config";
import { useT } from "@/components/providers/language-provider";
import type { Translate } from "@/lib/i18n";
import type { SettingsTab } from "@/lib/settings-tabs";
import type { PhoneChannel } from "@/lib/phone-channels";
import { cn } from "@/lib/utils";

/** A phone number of the salon's, as GET /api/phone-numbers lists it. */
export interface PhoneNumber {
  id: string;
  number: string;
  channel: PhoneChannel;
  label: string | null;
  active: boolean;
  createdAt: string;
}

/** What the Chats tab reads of the salon's settings, and the two it edits. */
interface ChatsSettings {
  businessName: string;
  services: SalonService[];
  hasDiary: boolean;
  voiceEnabled: boolean;
  chatbotEnabled: boolean;
  chatBookingEnabled: boolean;
  whatsappEnabled: boolean;
  instagramEnabled: boolean;
  instagramBusinessId: string | null;
  instagramUsername: string | null;
  facebookEnabled: boolean;
  facebookPageId: string | null;
  rebookTextsEnabled: boolean;
  salonFaq: string;
}

/**
 * Settings → Chats & texts: every channel and what it does for the salon
 * (Kikai switches them on; nothing here changes them), rebooking texts, and
 * the salon's own answers to common questions. Edits go into the page's form
 * and are saved with the rest of Settings.
 */
export function ChatsTab({
  settings,
  onChange,
  whatsappNumbers,
  voiceNumbers,
  texts,
  aiOn,
  diaryReady,
  choose,
}: {
  settings: ChatsSettings;
  onChange: (patch: Partial<Pick<ChatsSettings, "rebookTextsEnabled" | "salonFaq">>) => void;
  whatsappNumbers: PhoneNumber[];
  voiceNumbers: PhoneNumber[];
  texts: TextsStatus | null;
  /** Whether the AI add-ons are on the plan (plan.ts). */
  aiOn: { chatReplies: boolean; chatBooking: boolean };
  /** Whether the diary can take bookings (booking/readiness.ts). */
  diaryReady: boolean;
  /** Opens another tab, at a section. */
  choose: (tab: SettingsTab, anchor?: string) => void;
}) {
  const { t } = useT();
  // What rebooking texts still need, from what is on screen (the same tests
  // as salonCannotSend in src/lib/rebook.ts, but the switch itself).
  const rebookChat =
    settings.whatsappEnabled && whatsappNumbers.some((n) => n.active)
      ? "WhatsApp"
      : settings.instagramEnabled && settings.instagramUsername
        ? "Instagram"
        : null;
  const rebookNeeds = [
    !rebookChat && t("settings.rebook.needChat"),
    !diaryReady && t("settings.rebook.needDiary"),
    !settings.services.some((s) => s.rebookWeeks) && t("settings.rebook.needDue"),
  ].filter((x): x is string => Boolean(x));

  const numberList = (nums: PhoneNumber[]) =>
    nums
      .filter((p) => p.active)
      .map((p) => (p.label ? `${p.number} (${p.label})` : p.number))
      .join(", ");

  // Every channel, switched on or not, so the salon sees what it has and what
  // it could have. Kikai switches them on; nothing here changes them.
  const chatDoes = !aiOn.chatReplies
    ? t("settings.channels.chatStaffOnly")
    : settings.chatBookingEnabled && aiOn.chatBooking
    ? t("settings.channels.chatBooks")
    : settings.hasDiary
      ? t("settings.channels.chatNumber")
      : t("settings.channels.chatAnswers");
  const status = (enabled: boolean, ready: boolean, notReady: string) => channelStatus(enabled, ready, notReady, t);
  const channels: ChannelRow[] = [
    // Every booking's confirmation and reminder go this way, so first, and
    // never "Off": without a sender they all fail (sms-sender.ts).
    ...(texts
      ? [
          {
            id: "texts",
            name: t("settings.channels.texts"),
            icon: MessageSquareText,
            address: texts.ready && texts.sender ? t("settings.channels.textsFrom", { sender: texts.sender }) : "",
            does: texts.ready ? t("settings.channels.textsOn") : t("settings.channels.textsOff"),
            status: (texts.ready ? "on" : "waiting") as ChannelState,
            statusText: texts.ready ? t("settings.on") : t("settings.channels.notSetUp"),
          },
        ]
      : []),
    {
      id: "phone",
      name: t("settings.channels.phone"),
      icon: Phone,
      address: numberList(voiceNumbers),
      does: t("settings.channels.phoneDoes"),
      ...status(settings.voiceEnabled, Boolean(numberList(voiceNumbers)), t("settings.channels.noNumber")),
    },
    {
      id: "instagram",
      name: "Instagram",
      icon: Camera,
      address: settings.instagramUsername ? `@${settings.instagramUsername}` : "",
      does: chatDoes,
      ...status(settings.instagramEnabled, Boolean(settings.instagramBusinessId), t("settings.channels.notLinked")),
    },
    {
      id: "whatsapp",
      name: "WhatsApp",
      icon: MessageCircle,
      address: numberList(whatsappNumbers),
      does: chatDoes,
      ...status(settings.whatsappEnabled, Boolean(numberList(whatsappNumbers)), t("settings.channels.noNumber")),
    },
    {
      id: "facebook",
      name: "Facebook Messenger",
      icon: Send,
      address: "",
      does: chatDoes,
      ...status(settings.facebookEnabled, Boolean(settings.facebookPageId), t("settings.channels.notLinked")),
    },
    {
      id: "website",
      name: t("settings.channels.website"),
      icon: Globe,
      address: "",
      does: "",
      ...status(settings.chatbotEnabled, true, ""),
    },
  ];

  const botsOn =
    settings.voiceEnabled ||
    settings.chatbotEnabled ||
    settings.whatsappEnabled ||
    settings.instagramEnabled ||
    settings.facebookEnabled;

  return (
    <>
      <SettingsSection
        id="channels"
        title={t("settings.channels.title")}
        description={t("settings.channels.description")}
      >
        <ul className="divide-y divide-border overflow-hidden rounded-lg ring-1 ring-border">
          {channels.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                <c.icon className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {c.name}
                  {c.address && <span className="ml-1.5 font-normal text-muted-foreground">{c.address}</span>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {c.id === "website" ? (
                    <>
                      {t("settings.channels.websiteDoes")}{" "}
                      <a href="#online" className="font-medium underline underline-offset-2">
                        {t("settings.tab.online")}
                      </a>
                    </>
                  ) : (
                    c.does
                  )}
                </p>
              </div>
              <span className={cn("shrink-0 rounded-full px-2.5 py-0.5 text-xs font-semibold", STATUS_STYLE[c.status])}>
                {c.statusText}
              </span>
            </li>
          ))}
        </ul>
      </SettingsSection>

      {/* Rebooking texts (src/lib/rebook.ts): the salon's own choice, since
          they go to its clients in its name. Only where chats book, as the
          text's link opens one. */}
      {settings.chatBookingEnabled && (
        <SettingsSection
          id="rebooking"
          title={t("settings.rebook.title")}
          description={t("settings.rebook.description")}
          actions={
            <span
              className={cn(
                "rounded-full px-2.5 py-0.5 text-xs font-semibold",
                STATUS_STYLE[settings.rebookTextsEnabled ? "on" : "off"]
              )}
            >
              {settings.rebookTextsEnabled ? t("settings.on") : t("settings.off")}
            </span>
          }
        >
          <div className="space-y-3">
            <label className="flex items-start gap-2.5">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-primary"
                checked={settings.rebookTextsEnabled}
                onChange={(e) => onChange({ rebookTextsEnabled: e.target.checked })}
              />
              <span>
                <span className="font-medium">{t("settings.rebook.label")}</span>
                <span className="block text-xs text-muted-foreground">
                  {t("settings.rebook.how", { chat: rebookChat ?? t("settings.rebook.eitherChat") })}
                </span>
              </span>
            </label>
            <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
              {rebookSample(settings.businessName)}
            </p>
            {settings.rebookTextsEnabled && rebookNeeds.length > 0 && (
              <p role="status" className="rounded-lg bg-papaya-whip-700 px-3 py-2 text-xs text-papaya-whip-100">
                {t("settings.rebook.notSending", { reasons: rebookNeeds.join("; ") })}
              </p>
            )}
            <p className="text-xs text-muted-foreground">
              {t("settings.rebook.dueIn")}{" "}
              <button type="button" className="font-medium underline underline-offset-2" onClick={() => choose("services", "price-list")}>
                {t("settings.tab.services")}
              </button>
              {t("settings.rebook.dueExample")}
            </p>
          </div>
        </SettingsSection>
      )}

      {/* What the bots may tell customers about the salon beyond the hours,
          services, prices and team. They answer salon questions only
          from Settings, so anything not written anywhere gets "I'm not sure"
          rather than a guess. */}
      {botsOn && (
        <SettingsSection
          id="faq"
          title={t("settings.faq.title")}
          description={t("settings.faq.description")}
        >
          <div className="space-y-1.5">
            <Textarea
              aria-label={t("settings.faq.label")}
              value={settings.salonFaq}
              maxLength={SALON_FAQ_MAX}
              rows={8}
              placeholder={t("settings.faq.placeholder")}
              onChange={(e) => onChange({ salonFaq: e.target.value })}
              className="min-h-40"
            />
            <p className="flex justify-between gap-3 text-xs text-muted-foreground">
              <span>{t("settings.faq.hint")}</span>
              <span className="shrink-0 tabular-nums">
                {settings.salonFaq.length}/{SALON_FAQ_MAX}
              </span>
            </p>
          </div>
        </SettingsSection>
      )}
    </>
  );
}

type ChannelState = "on" | "waiting" | "off";

interface ChannelRow {
  id: string;
  name: string;
  icon: typeof Phone;
  address: string;
  does: string;
  status: ChannelState;
  statusText: string;
}

const STATUS_STYLE: Record<ChannelState, string> = {
  on: "bg-tea-green-800 text-tea-green-200",
  waiting: "bg-papaya-whip-700 text-papaya-whip-100",
  off: "bg-muted text-muted-foreground",
};

/** A channel's status: on and working, switched on but not set up yet, or off. */
function channelStatus(enabled: boolean, ready: boolean, notReady: string, t: Translate): { status: ChannelState; statusText: string } {
  if (!enabled) return { status: "off", statusText: t("settings.off") };
  return ready ? { status: "on", statusText: t("settings.on") } : { status: "waiting", statusText: notReady };
}

/**
 * What a rebooking text looks like. Texts to clients are in English, whatever
 * language the CRM is read in, so the example is too.
 */
function rebookSample(salon: string): string {
  return `“Hi Mai, your facial is due. Lan has Thursday at 3pm free. Book: https://…/r/Ab3kQ9 Stop these: https://…/r/Ab3kQ9/stop ${salon || "Your salon"}”`;
}
