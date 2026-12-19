/**
 * The organisation as the admin page edits it, and what its Save sends:
 * shared by the page and its sections (src/components/admin/org).
 */
export interface Org {
  id: string;
  name: string;
  slug: string;
  anthropicApiKeyOverride: string | null;
  usageMarkupPercent: number | null;
  enabled: boolean;
  /** The owner has not finished onboarding yet (src/app/(crm)/onboarding). */
  needsOnboarding?: boolean;
  /** The onboarding step they have reached, or null before they start. */
  onboardingStep?: string | null;
  settings: {
    businessName: string;
    // The salon's diary set-up, edited on its own Settings page; read here
    // only to say whether it can take bookings (bookingReadiness).
    services?: unknown;
    teamMembers?: unknown;
    businessHours?: unknown;
    diaryProvider?: string | null;
    chatbotEnabled: boolean;
    whatsappEnabled: boolean;
    chatBookingEnabled: boolean;
    diaryEnabled: boolean;
    voiceEnabled: boolean;
    whatsappSystemPrompt: string | null;
    calComApiKey: string | null;
    calComEventTypeId: string | null;
    instagramEnabled: boolean;
    instagramSystemPrompt: string | null;
    instagramBusinessId: string | null;
    /** The handle, for ig.me links in rebooking texts (src/lib/rebook.ts). */
    instagramUsername: string | null;
    /** Who the salon's texts come from: a name of up to 11 characters, or a number. */
    smsSender: string | null;
    instagramAccessToken: string | null;
    facebookEnabled: boolean;
    facebookSystemPrompt: string | null;
    facebookPageId: string | null;
    facebookPageAccessToken: string | null;
    metaAppSecret: string | null;
    instagramAppSecret: string | null;
    metaVerifyToken: string | null;
    whatsappAccessToken: string | null;
  } | null;
  users: Array<{
    id: string;
    email: string;
    name: string | null;
    role: string;
    createdAt: string;
    /** When they proved the address is theirs; null while unconfirmed. */
    emailVerified?: string | null;
  }>;
  phoneNumbers: Array<{
    id: string;
    number: string;
    channel: string;
    whatsappPhoneNumberId: string | null;
    smsSenderId?: string | null;
    active?: boolean;
    label: string | null;
  }>;
  _count: { leads: number; calls: number; websites: number };
  /** Whether texts are set up on the server, and its shared sender (sms-sender.ts). */
  textSending?: { configured: boolean; defaultSender: string | null };
}

/** The organisation's own fields this page saves (PUT /api/admin/organizations/[id]). */
export function orgBody(o: Org) {
  return {
    name: o.name,
    anthropicApiKeyOverride: o.anthropicApiKeyOverride,
    usageMarkupPercent: o.usageMarkupPercent,
    enabled: o.enabled,
  };
}

/** The settings this page saves (PUT /api/settings): features, keys and prompts. */
export function settingsBody(s: NonNullable<Org["settings"]>) {
  return {
    smsSender: s.smsSender,
    chatbotEnabled: s.chatbotEnabled,
    whatsappEnabled: s.whatsappEnabled,
    chatBookingEnabled: s.chatBookingEnabled,
    diaryEnabled: s.diaryEnabled,
    voiceEnabled: s.voiceEnabled,
    whatsappSystemPrompt: s.whatsappSystemPrompt,
    instagramEnabled: s.instagramEnabled,
    instagramSystemPrompt: s.instagramSystemPrompt,
    instagramBusinessId: s.instagramBusinessId,
    instagramUsername: s.instagramUsername,
    instagramAccessToken: s.instagramAccessToken,
    facebookEnabled: s.facebookEnabled,
    facebookSystemPrompt: s.facebookSystemPrompt,
    facebookPageId: s.facebookPageId,
    facebookPageAccessToken: s.facebookPageAccessToken,
    metaAppSecret: s.metaAppSecret,
    instagramAppSecret: s.instagramAppSecret,
    metaVerifyToken: s.metaVerifyToken,
    whatsappAccessToken: s.whatsappAccessToken,
    calComApiKey: s.calComApiKey,
    calComEventTypeId: s.calComEventTypeId,
  };
}

/** Everything Save sends, to compare with what was last loaded. */
export function snapshot(o: Org): string {
  return JSON.stringify({ org: orgBody(o), settings: o.settings ? settingsBody(o.settings) : null });
}

/** What Save would send from `edited`, laid over freshly loaded `fresh`. */
export function withEdits(fresh: Org, edited: Org): Org {
  return {
    ...fresh,
    ...orgBody(edited),
    settings: fresh.settings && edited.settings ? { ...fresh.settings, ...settingsBody(edited.settings) } : fresh.settings,
  };
}

