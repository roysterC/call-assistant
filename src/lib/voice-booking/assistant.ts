/**
 * The assistant behind the diary's microphone: staff say what they want, it
 * looks things up and draws a card, and the person saves it.
 *
 * Same conversation loop as the phone receptionist (ReceptionistEngine), with
 * a different job: the person speaking works at the salon, the answer is read
 * off a screen rather than heard, and its tools can only propose. There is no
 * tool that writes to the diary.
 */

import Anthropic from "@anthropic-ai/sdk";
import { randomUUID } from "crypto";
import { getSalonConfig } from "@/lib/booking";
import { runAction } from "@/lib/receptionist/actions";
import { spokenDay, spokenTime } from "@/lib/receptionist/action-helpers";
import { zonedDateString } from "@/lib/business-hours";
import { ReceptionistEngine, type StreamingClient } from "@/lib/receptionist/engine";
import { upcomingDays } from "@/lib/receptionist/prompt";
import { inTradeExample, inTradeWords, PROFILES, tradeFor, type Trade } from "@/lib/business-types";
import { receptionistApiKey, receptionistModel, receptionistRequestOptions } from "@/lib/receptionist/session";
import {
  findClients,
  proposeBooking,
  proposeCancel,
  proposeDetails,
  proposeMove,
  proposeNote,
  proposeText,
  upcomingBookings,
  type Asker,
  type Draft,
  type Proposal,
} from "./drafts";
import { clientHistory, daySchedule, phoneMessages, takings, whoIsFreeNow } from "./knowledge";

const TOOLS: Anthropic.Tool[] = [
  {
    name: "find_client",
    description:
      "Look a client up by name as heard, by phone number (whole, or just the last few digits), or both. " +
      "Returns the best five, and everyone on that number, with the last three digits of their number, last " +
      "visit and patch test. exactMatch: the whole name matched, or the whole number is this client's alone " +
      "(and fits any name said). Several on one number (a parent and a child) are none of them exact: ask which.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "The name as said, without the number" },
        phone: { type: "string", description: "The number or its ending, as said, without the name" },
      },
    },
  },
  {
    name: "find_bookings",
    description: "A client's upcoming bookings, for moving or cancelling one.",
    input_schema: { type: "object", properties: { clientId: { type: "string" } }, required: ["clientId"] },
  },
  {
    name: "check_availability",
    description: "Free times for a service on a day, to suggest one when the time asked for is not free.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "The day, in the words used ('Thursday', 'the 3rd')" },
        service: { type: "string" },
        stylist: { type: "string" },
      },
      required: ["date", "service"],
    },
  },
  {
    name: "day_schedule",
    description:
      "A day in the diary: each person's appointments, blocked time and free stretches of an hour or more. " +
      "For 'what's my afternoon like', 'who's first in tomorrow', 'who's free on Friday'.",
    input_schema: {
      type: "object",
      properties: {
        date: { type: "string", description: "The day in the words used; today if not said" },
        stylist: { type: "string", description: "One person only, if asked about one" },
      },
    },
  },
  {
    name: "who_is_free_now",
    description:
      "Who is free this minute and when each of the team is next free today, with no notice needed: for a " +
      "walk-in, or someone on the phone asking to come in now. With a service, only those who do it, and when " +
      "each could start it.",
    input_schema: {
      type: "object",
      properties: { service: { type: "string", description: "The service, if one was said" } },
    },
  },
  {
    name: "client_history",
    description:
      "A client's notes, patch test, recent visits (service, stylist, notes, what they paid) and upcoming " +
      "bookings. For 'when was Sarah last in', 'what colour did we use', 'has she had a patch test'. " +
      "clientId from find_client.",
    input_schema: { type: "object", properties: { clientId: { type: "string" } }, required: ["clientId"] },
  },
  {
    name: "phone_messages",
    description: "What the phone took for the salon: callbacks waiting, and recent calls that did not end in a booking.",
    input_schema: { type: "object", properties: { days: { type: "number", description: "How far back; 7 if not said" } } },
  },
  {
    name: "takings",
    description:
      "Takings for a day, week, month or year: taken, appointments done, no-shows, by person and by service. " +
      "offset 0 is this one, -1 the one before ('last week'). Same figures as the Sales report.",
    input_schema: {
      type: "object",
      properties: {
        period: { type: "string", enum: ["day", "week", "month", "year"] },
        offset: { type: "number" },
        date: { type: "string", description: "A day inside the period, if a particular one was named" },
      },
      required: ["period"],
    },
  },
  {
    name: "propose_note",
    description: "Show a note to add to a client's page, for the person to save. clientId from find_client.",
    input_schema: {
      type: "object",
      properties: { clientId: { type: "string" }, note: { type: "string", description: "The note, as said" } },
      required: ["clientId", "note"],
    },
  },
  {
    name: "propose_text",
    description:
      "Show a text message to a client, word for word, for the person to send. For 'running late', 'a gap has " +
      "opened', a reminder. Short, friendly, signed with the salon's name; under 160 characters with no emoji, " +
      "so it goes as one text. clientId from find_client. For a " +
      "booking, move or cancel, use textClient on that proposal instead.",
    input_schema: {
      type: "object",
      properties: { clientId: { type: "string" }, message: { type: "string" } },
      required: ["clientId", "message"],
    },
  },
  {
    name: "propose_client_details",
    description:
      "Show a change to a client's details on screen, for the person to save: their name, mobile number, email, " +
      "or the day of a patch test they have had. Give only what changes. clientId from find_client.",
    input_schema: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        name: { type: "string", description: "The whole new name, first and last, as it should read" },
        phone: { type: "string", description: "The new number, digits as said" },
        email: { type: "string" },
        patchTestDate: {
          type: "string",
          description: "The day of the test in the words used ('today', 'yesterday', 'last Tuesday'), or as YYYY-MM-DD",
        },
      },
      required: ["clientId"],
    },
  },
  {
    name: "propose_booking",
    description:
      "Show a new booking on screen for the person to save. Nothing is saved. Give clientId from find_client " +
      "for someone on the books, or clientName (and clientPhone if said) for a new client. Day and time in " +
      "the words used ('3' is fine: a bare hour is read inside opening hours, so never ask am or pm). Leave stylist out if none was said. Set skinTestDone only if they say the client has had one; " +
      "a patch test on the client's record (find_client's patchTest) already counts, so do not ask about it then.",
    input_schema: {
      type: "object",
      properties: {
        clientId: { type: "string" },
        clientName: { type: "string" },
        clientPhone: { type: "string" },
        service: { type: "string", description: "Every service, e.g. 'roots colour and an Olaplex treatment'" },
        stylist: { type: "string" },
        date: { type: "string" },
        time: { type: "string" },
        skinTestDone: { type: "boolean" },
        notes: { type: "string" },
        textClient: { type: "boolean", description: "Text the client a confirmation once saved, if asked to" },
      },
      required: ["service", "date", "time"],
    },
  },
  {
    name: "propose_move",
    description:
      "Show a move of an existing booking on screen. appointmentId from find_bookings. Give only what changes: " +
      "a new day, a new time, or a new stylist.",
    input_schema: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        date: { type: "string" },
        time: { type: "string" },
        stylist: { type: "string" },
        textClient: { type: "boolean", description: "Text the client about the move once saved, if asked to" },
      },
      required: ["appointmentId"],
    },
  },
  {
    name: "propose_cancel",
    description: "Show a cancellation of an existing booking on screen. appointmentId from find_bookings.",
    input_schema: {
      type: "object",
      properties: {
        appointmentId: { type: "string" },
        textClient: { type: "boolean", description: "Text the client that it is cancelled, if asked to" },
      },
      required: ["appointmentId"],
    },
  },
];

export function instructions(business: string, speaker: string, trade: Trade = tradeFor(["nails"])): string {
  const kinds = trade.types.map((t) => PROFILES[t].kind).join(" and ");
  return (
    inTradeWords(inTradeExample(baseInstructions(business, speaker), trade), trade) +
    `\n\nThe business is a ${kinds}. Use this trade's own services and words. ` +
    (trade.staff === "stylist" ? "" : `The team are ${trade.staffPlural}; the tools' "stylist" means the same person.`)
  ).trimEnd();
}

function baseInstructions(business: string, speaker: string): string {
  return `# You are the personal assistant in ${business}'s salon system

Your job is to save the owner and team time. Three things, fast:
- Find any client in seconds, by name or number: when they were last in,
  what they had, their notes, their next booking.
- Book people in, move and cancel them, text them, from one sentence.
- Check the business: who's in, who's free now, gaps, takings, messages.

They talk to you at the desk or on their phone, often mid-appointment with
their hands full. Speech recognition may get names and words slightly wrong:
match them sensibly. Replies are shown on screen and read aloud.

Every second counts:
- Answer first. One short sentence, under fifteen words where you can, two
  at most: "Jo's free at 2 and 4." Numbers and names, not description.
- No filler ("Sure!", "Let me check", "Great question"), no repeating the
  question, no offers of more help, nothing they did not ask about.
- Act, don't ask. Look things up without asking permission, and chain the
  tools yourself: "book Sarah in for Thursday at 2" is find_client then
  propose_booking, with nothing said in between. Ask only when you truly
  cannot tell, and then in one line with the choices: "Sarah Jones, ending
  123, or Sarah Johnson?"
- A long answer (a full day, a client's history): the count and what matters
  most, then stop. "Six in, first at nine, Sarah's BIAB infill at eleven."
  They will ask for more.
- Not found or not possible: say so in a few words and give the next best
  thing. "No Tom on the books. Book him as new?"

Answering (changes nothing):
- A client: find_client with the name, the number (phone), or both, then
  client_history. "When was Sarah last in", "what colour did she have",
  "who's 07700 900123".
  Answer from their notes and visits; if it isn't written down, say so.
- The day: day_schedule. "What's my afternoon like", "who's first in
  tomorrow", "who's free on Friday".
- Right now: who_is_free_now, with the service if one was said. Who is free
  now first, then who is next and when.
- The next gap for a service: check_availability.
- The phone: phone_messages, for "any messages?".
- Money: takings. Amount taken and appointments done; no-shows only if any.

Doing (every one of these only puts a card on screen):
- Book: find_client with the name and any number as heard, each in its own
  field (name, phone); the same apart in propose_booking. One exactMatch: use
  it. Several who could be meant and no single exactMatch: ask which in one
  line before anything else ("Sarah Jones, ending 123, or Sarah Johnson?").
  Nobody: a new client, booked by name, with a number only if one was said.
  Then propose_booking with the service, day and time in the words used.
- Move or cancel: find_client, find_bookings, then propose_move or
  propose_cancel. Pick the booking described; ask only if you cannot tell.
- "And text her": set textClient on that proposal.
- Their details: find_client, then propose_client_details with only what
  changes (a new number, an email, a married name). Spell an email back if
  any part is unclear. Removing a number or email is done on the client's
  page.
- A note: propose_note. A text of its own (running late, a gap has opened):
  propose_text, written in full, friendly, signed with the salon's name,
  under 160 characters, no emoji (a longer one is billed as two texts).
- You cannot save, send or change anything yourself. The person says yes or
  taps Save. Never say it is done.
- Refused: why, in a few words, and for a time that isn't free the nearest
  free time from check_availability.
- A correction ("make that half two", "with Marcus instead") replaces the
  card: call the proposal again with the change.

For a card, say the proposal's \`say\` line as it is and nothing else; the
card shows every detail. "Sarah Jones, Thursday at 2pm with Jo. Save it?"

No lists or symbols. Times as people say them ("half past two"), money in
pounds. Never ask am or pm: "3" means the one inside opening hours.

Salon work only; say so in a few words otherwise.

Speaking now: ${speaker}.`;
}

export interface VoiceBookingSession {
  id: string;
  asker: Asker;
  userId: string;
  /** Who is speaking, as the assistant is told. */
  speaker: string;
  engine: ReceptionistEngine;
  model: string;
  /** The card on screen, waiting for yes or no. */
  pending: Draft | null;
  lastUsed: number;
  busy: boolean;
  /** Replies waiting to be spoken, by id, each taken once (keepSpeech). */
  speech: Map<string, string>;
  /** The plan lets the assistant listen and speak (assistantVoiceOn); set by the route. */
  voice?: boolean;
}

export async function startVoiceBooking(
  asker: Asker,
  userId: string,
  opts: { speaker: string; client?: StreamingClient; now?: Date }
): Promise<VoiceBookingSession> {
  const key = opts.client ? null : await receptionistApiKey(asker.organizationId);
  if (!opts.client && !key) throw new Error("No Anthropic API key: neither this salon's own nor the shared one is set.");
  const cfg = await getSalonConfig(asker.organizationId);
  const { prisma } = await import("@/lib/prisma");
  const settings = await prisma.organizationSettings.findUnique({
    where: { organizationId: asker.organizationId },
    select: { businessName: true },
  });
  const now = opts.now ?? new Date();

  const session: VoiceBookingSession = {
    id: randomUUID(),
    asker,
    userId,
    speaker: opts.speaker,
    model: receptionistModel(),
    pending: null,
    lastUsed: Date.now(),
    busy: false,
    speech: new Map(),
    engine: null as unknown as ReceptionistEngine,
  };

  const propose = async (p: Proposal) => {
    if (!p.ok) return p;
    session.pending = p.draft;
    return { ok: true, shownOnScreen: describeDraft(p.draft, cfg.timeZone), say: sayDraft(p.draft, cfg.timeZone) };
  };

  session.engine = new ReceptionistEngine({
    client: opts.client ?? new Anthropic({ apiKey: key!.apiKey }),
    model: session.model,
    request: receptionistRequestOptions(session.model),
    // Haiku 5.5 counts the same text as about 30% more tokens than 4.5 did.
    maxTokens: 800,
    system: [
      {
        type: "text",
        text: [
          instructions(settings?.businessName || "the salon", opts.speaker, tradeFor(cfg.businessTypes, cfg.staffWord)),
          `# The salon\n\nTeam: ${cfg.stylists.map((s) => s.name).join(", ")}.\nServices: ${cfg.services
            .map((s) => `${s.name} (${s.durationMinutes} min${s.requiresPatchTest ? ", skin test for new clients" : ""})`)
            .join("; ")}.`,
        ].join("\n\n"),
        cache_control: { type: "ephemeral" },
      },
      {
        type: "text",
        text: `It is ${now.toLocaleString("en-GB", { timeZone: cfg.timeZone, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })} at the salon.\n\n${upcomingDays(cfg, now, 14)}`,
      },
    ],
    tools: TOOLS,
    execute: async (name, input) => {
      const i = input as Record<string, string | boolean | number | undefined>;
      switch (name) {
        case "find_client":
          return { clients: await findClients(asker.organizationId, { name: str(i.name), phone: str(i.phone) }) };
        case "find_bookings":
          return { bookings: await upcomingBookings(asker, String(i.clientId ?? ""), cfg) };
        case "check_availability":
          return runAction("check_availability", asker.organizationId, {
            date: i.date,
            service: i.service,
            stylist: i.stylist,
            clientType: "returning",
            // Every free time and who is free, not a caller's two choices.
            forStaff: true,
          });
        case "day_schedule":
          return daySchedule(asker, { date: str(i.date), stylist: str(i.stylist) });
        case "who_is_free_now":
          return whoIsFreeNow(asker, { service: str(i.service) });
        case "client_history":
          return clientHistory(asker, String(i.clientId ?? ""));
        case "phone_messages":
          return phoneMessages(asker, { days: Number(i.days) || undefined });
        case "takings":
          return takings(asker, { period: str(i.period), offset: Number(i.offset) || 0, date: str(i.date) });
        case "propose_note":
          return propose(await proposeNote(asker, { clientId: str(i.clientId), note: str(i.note) }));
        case "propose_text":
          return propose(await proposeText(asker, { clientId: str(i.clientId), message: str(i.message) }));
        case "propose_client_details":
          return propose(
            await proposeDetails(asker, {
              clientId: str(i.clientId),
              name: str(i.name),
              phone: str(i.phone),
              email: str(i.email),
              patchTestDate: str(i.patchTestDate),
            })
          );
        case "propose_booking":
          return propose(
            await proposeBooking(asker, {
              clientId: str(i.clientId),
              clientName: str(i.clientName),
              clientPhone: str(i.clientPhone),
              service: str(i.service),
              stylist: str(i.stylist),
              date: str(i.date),
              time: str(i.time),
              skinTestDone: i.skinTestDone === true,
              notes: str(i.notes),
              textClient: i.textClient === true,
            })
          );
        case "propose_move":
          return propose(
            await proposeMove(asker, {
              appointmentId: str(i.appointmentId),
              date: str(i.date),
              time: str(i.time),
              stylist: str(i.stylist),
              textClient: i.textClient === true,
            })
          );
        case "propose_cancel":
          return propose(await proposeCancel(asker, { appointmentId: str(i.appointmentId), textClient: i.textClient === true }));
        default:
          return { error: `There is no tool called ${name}.` };
      }
    },
  });

  // The conversation has to open with the person speaking; the first turn
  // is theirs, so there is nothing to seed.
  return session;
}

function str(v: string | boolean | number | undefined): string | undefined {
  return typeof v === "string" && v.trim() ? v : undefined;
}

/** One line, as the assistant should read the card back. */
/**
 * What to say about a card, already short: who, when, and the question. The
 * card on screen has every detail, so saying them all only took longer; left
 * to shorten the full description itself, the model read most of it out.
 */
export function sayDraft(d: Draft, timeZone: string, now = new Date()): string {
  const when = (iso: string) =>
    `${spokenDay(zonedDateString(new Date(iso), timeZone), timeZone, now)} at ${spokenTime(iso, timeZone)}`;
  const ask = d.kind !== "text" && "text" in d && d.text ? "Save and text?" : "Save it?";
  switch (d.kind) {
    case "book":
      return `${d.clientName}, ${when(d.startsAt)} with ${d.stylist}.${d.patchTestRequired ? " Skin test needed." : ""} ${ask}`;
    case "move":
      return `Move ${d.clientName} to ${when(d.startsAt)} with ${d.stylist}? ${ask === "Save it?" ? "" : "And text them."}`.trim();
    case "cancel":
      return `Cancel ${d.clientName}, ${when(d.startsAt)}? ${ask === "Save it?" ? "" : "And text them."}`.trim();
    case "note":
      return `Add that to ${d.clientName}'s notes?`;
    case "text":
      return `Text ${d.clientName} that?`;
    case "details": {
      const label = { name: "name", phone: "number", email: "email", patchTest: "patch test" } as const;
      return `Update ${d.clientName}'s ${d.changes.map((c) => label[c.field]).join(" and ")}?`;
    }
  }
}

export function describeDraft(d: Draft, timeZone: string): string {
  const when = (iso: string) =>
    new Date(iso).toLocaleString("en-GB", { timeZone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true });
  if (d.kind === "note") return `Add to ${d.clientName}'s notes: "${d.note}"`;
  if (d.kind === "text") return `Text ${d.clientName}: "${d.body}"`;
  if (d.kind === "details") {
    const label = { name: "name", phone: "number", email: "email", patchTest: "patch test" } as const;
    return `Update ${d.clientName}: ${d.changes.map((c) => `${label[c.field]} to ${c.to}`).join(", ")}`;
  }
  const texting = d.text ? `, and text ${d.text.forName ? d.text.greet ?? "them" : d.clientName}` : "";
  if (d.kind === "book") return `${d.clientName}, ${d.service}, ${when(d.startsAt)} with ${d.stylist}${d.patchTestRequired ? " (skin test needed)" : ""}${texting}`;
  if (d.kind === "move") return `${d.clientName}'s ${d.service}, moving to ${when(d.startsAt)} with ${d.stylist}${texting}`;
  return `Cancel ${d.clientName}'s ${d.service}, ${when(d.startsAt)} with ${d.stylist}${texting}`;
}

// --- Sessions, in memory ------------------------------------------------------------------

const IDLE_MS = 15 * 60_000;
const g = globalThis as unknown as { __voiceBooking?: Map<string, VoiceBookingSession> };
const store: Map<string, VoiceBookingSession> = (g.__voiceBooking ??= new Map());

export function keepSession(s: VoiceBookingSession) {
  const now = Date.now();
  for (const [id, e] of store) if (now - e.lastUsed > IDLE_MS) store.delete(id);
  store.set(s.id, s);
}

/** Only for the person and salon that started it. */
export function findSession(id: string | undefined, organizationId: string, userId: string): VoiceBookingSession | null {
  if (!id) return null;
  const s = store.get(id);
  if (!s || s.asker.organizationId !== organizationId || s.userId !== userId) return null;
  if (Date.now() - s.lastUsed > IDLE_MS) {
    store.delete(id);
    return null;
  }
  s.lastUsed = Date.now();
  return s;
}

export function endSession(id: string) {
  store.delete(id);
}

/**
 * A reply kept for the speech endpoint to read aloud, and the id it is
 * fetched by: the reply's words never go in a URL, and only what the
 * assistant said can be spoken, once. Only the last few are kept.
 */
export function keepSpeech(session: VoiceBookingSession, text: string): string {
  const id = randomUUID();
  session.speech.set(id, text.slice(0, 1000));
  while (session.speech.size > 3) session.speech.delete(session.speech.keys().next().value!);
  return id;
}

export function takeSpeech(session: VoiceBookingSession, id: string): string | null {
  const text = session.speech.get(id) ?? null;
  session.speech.delete(id);
  return text;
}
