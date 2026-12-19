"use client";

import { staffWordsOf } from "@/lib/staff-word";
import { bookingReadiness, missingText } from "@/lib/booking/readiness";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { parseSmsSender, SENDER_NAME_MAX, textsStatus } from "@/lib/sms-sender";
import { AlertTriangle, CheckCircle2, ExternalLink } from "lucide-react";
import type { Org } from "./types";

type OrgSettings = NonNullable<Org["settings"]>;

/**
 * Features and prompts (super-admin only): which channels and add-ons are on,
 * the text sender, the salon's Meta app and channel keys, and Cal.com. Edits
 * go into the page's form and are saved with the rest of the page.
 */
export function FeaturesCard({
  org,
  updateFeature,
}: {
  org: Org;
  updateFeature: <K extends keyof OrgSettings>(key: K, value: OrgSettings[K]) => void;
}) {
  if (!org.settings) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Features and prompts</CardTitle>
      </CardHeader>
      <CardContent className="space-y-5">
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground uppercase tracking-wider">
            Enabled features
          </p>

          <FeatureToggle
            label="Website chatbot"
            description="Chat on the salon's booking page and own website, set up in its Settings"
            enabled={org.settings.chatbotEnabled}
            onToggle={(v) => updateFeature("chatbotEnabled", v)}
          />
          <FeatureToggle
            label="WhatsApp"
            description="Inbound WhatsApp Business messaging"
            enabled={org.settings.whatsappEnabled}
            onToggle={(v) => updateFeature("whatsappEnabled", v)}
          />
          <FeatureToggle
            label="Instagram"
            description="Inbound Instagram DMs via Meta Graph API"
            enabled={org.settings.instagramEnabled}
            onToggle={(v) => updateFeature("instagramEnabled", v)}
          />
          <FeatureToggle
            label="Facebook Messenger"
            description="Inbound Messenger DMs via Meta Graph API"
            enabled={org.settings.facebookEnabled}
            onToggle={(v) => updateFeature("facebookEnabled", v)}
          />
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            The diary, clients, sales and the salon&apos;s website are the base plan: always on. The switches
            here say whether an add-on is set up; on a billed salon it works only while it is on the plan
            (Plan and billing, above).
          </p>
          <FeatureToggle
            label="Book from messages"
            description="WhatsApp, Instagram and Messenger book into the diary, read back and confirmed like the phone. Needs the salon's diary set up."
            enabled={org.settings.chatBookingEnabled}
            onToggle={(v) => updateFeature("chatBookingEnabled", v)}
          />
          <FeatureToggle
            label="Phone receptionist"
            description="Calls to the salon's Voice numbers answered by our receptionist"
            enabled={org.settings.voiceEnabled}
            onToggle={(v) => updateFeature("voiceEnabled", v)}
          />
          <BookingStatus org={org} />
        </div>

        {/* Texts: confirmations, reminders and rebooking texts. Without a
            sender every one of them fails (src/lib/sms-sender.ts). */}
        <div className="border-t border-border pt-5 space-y-2">
          <label htmlFor="sms-sender" className="text-sm font-medium">
            Text sender name
          </label>
          <p className="text-xs text-muted-foreground">
            Who confirmation, reminder and rebooking texts come from, as the client&apos;s phone shows it: up
            to {SENDER_NAME_MAX} letters, numbers and spaces, e.g. &ldquo;HOANG NAILS&rdquo;. Clients cannot
            reply to a name, so every text carries the salon&apos;s contact number.
          </p>
          <Input
            id="sms-sender"
            value={org.settings.smsSender ?? ""}
            maxLength={16}
            placeholder={org.textSending?.defaultSender ? `Blank: ${org.textSending.defaultSender}` : "HOANG NAILS"}
            onChange={(e) => updateFeature("smsSender", e.target.value || null)}
            className="max-w-xs"
          />
          <TextsStatusLine org={org} />
        </div>

        {/* The salon's own Meta app: signs WhatsApp, Instagram and Messenger webhooks */}
        <div className="border-t border-border pt-5">
          <label className="text-sm font-medium">This salon&apos;s Meta app</label>
          <p className="text-xs text-muted-foreground mt-1">
            The app that carries the salon&apos;s WhatsApp, Instagram and Messenger. Meta signs
            every message it sends us with the app secret (App settings → Basic), and the verify
            token is whatever you type into the app&apos;s webhook settings. Webhook URLs:{" "}
            <code className="text-[10px]">/api/whatsapp/webhook</code> and{" "}
            <code className="text-[10px]">/api/meta/webhook</code>.
          </p>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium">App secret</label>
              <Input
                type="password"
                autoComplete="off"
                placeholder="32 hex characters"
                value={org.settings.metaAppSecret || ""}
                onChange={(e) => updateFeature("metaAppSecret", e.target.value || null)}
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Webhook verify token</label>
              <Input
                type="password"
                autoComplete="off"
                placeholder="Any long random string"
                value={org.settings.metaVerifyToken || ""}
                onChange={(e) => updateFeature("metaVerifyToken", e.target.value || null)}
                className="mt-1"
              />
            </div>
          </div>
          {!org.settings.metaAppSecret &&
            (org.settings.whatsappEnabled || org.settings.instagramEnabled || org.settings.facebookEnabled) && (
              <p className="text-xs text-papaya-whip-100 mt-2">
                No app secret yet: this salon&apos;s messages are being checked with the shared
                key from the server&apos;s settings, which is being retired.
              </p>
            )}
        </div>

        <div className="border-t border-border pt-5">
          <label className="text-sm font-medium">WhatsApp (Cloud API)</label>
          <p className="text-xs text-muted-foreground mt-1">
            Replies go from the number the customer wrote to (add it under Phone numbers with
            its Phone Number ID), using this salon&apos;s access token.
          </p>
          <div className="mt-3 md:max-w-[50%] md:pr-1.5">
            <label className="text-xs font-medium">Access token</label>
            <Input
              type="password"
              autoComplete="off"
              placeholder="EAA..."
              value={org.settings.whatsappAccessToken || ""}
              onChange={(e) => updateFeature("whatsappAccessToken", e.target.value || null)}
              className="mt-1"
            />
          </div>
        </div>

        <div className="border-t border-border pt-5">
          <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            WhatsApp system prompt
          </label>
          <Textarea
            value={org.settings.whatsappSystemPrompt || ""}
            onChange={(e) =>
              updateFeature(
                "whatsappSystemPrompt",
                e.target.value || null
              )
            }
            rows={6}
            placeholder="Leave empty to auto-generate from business name + services + hours."
            className="mt-1 font-mono text-xs"
          />
          <p className="text-[10px] text-muted-foreground mt-1">
            When empty, the WhatsApp bot auto-builds a prompt from this
            org&apos;s business info.
          </p>
        </div>

        {/* Instagram Direct Messages (Meta Graph API) */}
        <div className="border-t border-border pt-5">
          <label className="text-sm font-medium">
            Instagram (Meta Graph API)
          </label>
          <p className="text-xs text-muted-foreground mt-1">
            The salon&apos;s Instagram professional account, added in the Meta app&apos;s
            Instagram API setup (no Facebook Page needed). The account ID and token
            come from &quot;Generate access tokens&quot;; the webhook points at{" "}
            <code className="text-[10px]">/api/meta/webhook</code>, subscribed to{" "}
            <code className="text-[10px]">messages</code>. Unified Login apps sign with the
            Meta app secret above; only Instagram Login apps need their own below.
          </p>
          <a
            href="https://developers.facebook.com/docs/messenger-platform/instagram/"
            target="_blank"
            rel="noreferrer"
            className="text-xs text-primary hover:underline inline-flex items-center gap-1 mt-2"
          >
            <ExternalLink className="w-3 h-3" />
            Instagram Messaging setup docs
          </a>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium">
                Instagram Business Account ID
              </label>
              <Input
                placeholder="17841400000000000"
                value={org.settings.instagramBusinessId || ""}
                onChange={(e) =>
                  updateFeature(
                    "instagramBusinessId",
                    e.target.value || null
                  )
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">
                Instagram username
              </label>
              <Input
                placeholder="hoangnails"
                value={org.settings.instagramUsername || ""}
                onChange={(e) =>
                  updateFeature("instagramUsername", e.target.value.replace(/^@/, "") || null)
                }
                className="mt-1"
              />
              <p className="text-[11px] text-muted-foreground mt-1">
                Without the @. Rebooking texts link to ig.me/m/ this.
              </p>
            </div>
            <div>
              <label className="text-xs font-medium">
                Access token
              </label>
              <Input
                type="password"
                placeholder="IGAA..."
                value={org.settings.instagramAccessToken || ""}
                onChange={(e) =>
                  updateFeature(
                    "instagramAccessToken",
                    e.target.value || null
                  )
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">Instagram app secret</label>
              <Input
                type="password"
                autoComplete="off"
                placeholder="From Instagram → API setup with Instagram login"
                value={org.settings.instagramAppSecret || ""}
                onChange={(e) => updateFeature("instagramAppSecret", e.target.value || null)}
                className="mt-1"
              />
              <p className="text-[10px] text-muted-foreground mt-1">
                Only for apps on Instagram Login (IGAA tokens), which sign with Instagram&apos;s own secret. Unified Login (EAA tokens): leave blank.
              </p>
            </div>
          </div>
          <label className="text-xs font-medium mt-3 block">
            Instagram system prompt
          </label>
          <Textarea
            value={org.settings.instagramSystemPrompt || ""}
            onChange={(e) =>
              updateFeature(
                "instagramSystemPrompt",
                e.target.value || null
              )
            }
            rows={4}
            placeholder="Leave empty for auto-generated channel prompt."
            className="mt-1 font-mono text-xs"
          />
        </div>

        {/* Facebook Messenger (Meta Graph API) */}
        <div className="border-t border-border pt-5">
          <label className="text-sm font-medium">
            Facebook Messenger (Meta Graph API)
          </label>
          <p className="text-xs text-muted-foreground mt-1">
            Requires a Meta app with Messenger Platform, a Facebook Page
            with the Page access token, and the webhook subscription on
            the <code className="text-[10px]">page.messages</code> field.
          </p>
          <a
            href="https://developers.facebook.com/docs/messenger-platform/webhooks/"
            target="_blank"
            rel="noreferrer"
            className="text-xs text-primary hover:underline inline-flex items-center gap-1 mt-2"
          >
            <ExternalLink className="w-3 h-3" />
            Messenger webhook setup docs
          </a>
          <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="text-xs font-medium">
                Facebook Page ID
              </label>
              <Input
                placeholder="123456789012345"
                value={org.settings.facebookPageId || ""}
                onChange={(e) =>
                  updateFeature(
                    "facebookPageId",
                    e.target.value || null
                  )
                }
                className="mt-1"
              />
            </div>
            <div>
              <label className="text-xs font-medium">
                Page access token
              </label>
              <Input
                type="password"
                placeholder="EAA..."
                value={org.settings.facebookPageAccessToken || ""}
                onChange={(e) =>
                  updateFeature(
                    "facebookPageAccessToken",
                    e.target.value || null
                  )
                }
                className="mt-1"
              />
            </div>
          </div>
          <label className="text-xs font-medium mt-3 block">
            Messenger system prompt
          </label>
          <Textarea
            value={org.settings.facebookSystemPrompt || ""}
            onChange={(e) =>
              updateFeature(
                "facebookSystemPrompt",
                e.target.value || null
              )
            }
            rows={4}
            placeholder="Leave empty for auto-generated channel prompt."
            className="mt-1 font-mono text-xs"
          />
        </div>

        <div className="border-t border-border pt-5">
          <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
            Phone receptionist
          </label>
          <p className="text-sm text-muted-foreground mt-1">
            Its instructions are generated from this salon&apos;s settings
            at the start of every call. Calls reach it through the
            salon&apos;s Voice numbers (below) once Twilio points them at
            /api/twilio/voice.
          </p>

          {/* Cal.com integration — books an event when the voice agent
              creates a callback. Optional; leave blank to skip. */}
          <div className="mt-4 pt-4 border-t border-border">
            <label className="text-sm font-medium">
              Cal.com booking (optional)
            </label>
            <p className="text-xs text-muted-foreground mt-1">
              When both values are set, callbacks booked via the voice
              agent will also create a Cal.com event. Leave blank to
              skip — callbacks will still be recorded in the CRM.
            </p>
            <a
              href="https://app.cal.com/settings/developer/api-keys"
              target="_blank"
              rel="noreferrer"
              className="text-xs text-primary hover:underline inline-flex items-center gap-1 mt-2"
            >
              <ExternalLink className="w-3 h-3" />
              Get a Cal.com API key
            </a>
            <div className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium">
                  Cal.com API key
                </label>
                <Input
                  type="password"
                  placeholder="cal_live_..."
                  value={org.settings.calComApiKey || ""}
                  onChange={(e) =>
                    updateFeature(
                      "calComApiKey",
                      e.target.value || null
                    )
                  }
                  className="mt-1"
                />
              </div>
              <div>
                <label className="text-xs font-medium">
                  Event Type ID
                </label>
                <Input
                  placeholder="e.g. 12345"
                  value={org.settings.calComEventTypeId || ""}
                  onChange={(e) =>
                    updateFeature(
                      "calComEventTypeId",
                      e.target.value || null
                    )
                  }
                  className="mt-1"
                />
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/** Whether the salon's texts can go, from what is on screen as the sender is typed. */
function TextsStatusLine({ org }: { org: Org }) {
  const typed = parseSmsSender(org.settings?.smsSender ?? null);
  const own = org.phoneNumbers.find((p) => p.channel === "sms" && p.active !== false);
  const status = textsStatus({
    configured: org.textSending?.configured ?? false,
    smsNumber: own ? own.smsSenderId || own.number : null,
    salonSender: typed.ok ? typed.value : null,
    defaultSender: org.textSending?.defaultSender ?? null,
  });
  if (!typed.ok) {
    return (
      <p className="flex items-start gap-2 rounded-md border border-papaya-whip-400 bg-papaya-whip-700 px-3 py-2 text-xs text-papaya-whip-100">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{typed.reason}</span>
      </p>
    );
  }
  return status.ready ? (
    <p className="flex items-start gap-2 rounded-md border border-tea-green-600 bg-tea-green-900 px-3 py-2 text-xs text-tea-green-200">
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Texts go out from <strong>{status.sender}</strong>
        {own ? " (the salon's own texting number)" : !typed.value ? " (the shared default)" : ""}.
      </span>
    </p>
  ) : (
    <p className="flex items-start gap-2 rounded-md border border-papaya-whip-400 bg-papaya-whip-700 px-3 py-2 text-xs text-papaya-whip-100">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        {status.problem === "not_configured"
          ? "Texts are not set up on the server (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN), so no salon's texts can go."
          : "This salon cannot send texts: no sender. Confirmations, reminders and rebooking texts all fail until one is set here."}
      </span>
    </p>
  );
}


/**
 * Whether the salon's diary can take bookings, under the switches that book
 * into it. Read from its saved Settings (services, team, hours), which this
 * page does not edit. Until it can, the phone and the chats take messages
 * instead, and nothing else says so.
 */
function BookingStatus({ org }: { org: Org }) {
  const s = org.settings;
  if (!s) return null;
  const staff = staffWordsOf((s as { staffWord?: string | null }).staffWord);
  const r = bookingReadiness({
    services: s.services,
    teamMembers: s.teamMembers,
    businessHours: s.businessHours,
    diaryProvider: s.diaryProvider,
    staff,
  });
  const books = s.voiceEnabled || s.chatBookingEnabled;
  return r.ready ? (
    <p className="flex items-start gap-2 rounded-md border border-tea-green-600 bg-tea-green-900 px-3 py-2 text-xs text-tea-green-200">
      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        The diary is ready to take bookings
        {books ? ": the phone and chats switched on above book into it." : "."}
      </span>
    </p>
  ) : (
    <p className="flex items-start gap-2 rounded-md border border-papaya-whip-400 bg-papaya-whip-700 px-3 py-2 text-xs text-papaya-whip-100">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>
        Not taking bookings yet: {missingText(r)}.{" "}
        {books && "Until then the phone and chats take messages instead. "}
        Set these up in the salon&apos;s own Settings (View as org).
      </span>
    </p>
  );
}

function FeatureToggle({
  label,
  description,
  enabled,
  onToggle,
  locked = false,
}: {
  label: string;
  description: string;
  enabled: boolean;
  onToggle: (v: boolean) => void;
  /** On because something else needs it: shown, not switchable. */
  locked?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <p className="text-sm font-medium">{label}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <Button
        variant={enabled ? "default" : "outline"}
        size="sm"
        disabled={locked}
        onClick={() => onToggle(!enabled)}
      >
        {enabled ? "Enabled" : "Disabled"}
      </Button>
    </div>
  );
}
