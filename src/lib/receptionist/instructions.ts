/**
 * The generated parts of the receptionist's instructions: the stance on
 * availability and the read-back (buildAvailabilityStance), the rules for
 * getting a caller's details and ending the call, and the whole prompt put
 * together from the salon's settings (composeVoicePrompt).
 *
 * The stance comes from the same capability object as the tools
 * (tool-definitions.ts), so the two cannot contradict each other.
 */

import { describeHoursForPrompt } from "@/lib/business-hours";
import {
  describeServicesForPrompt,
  describeTeamForPrompt,
} from "@/lib/salon-config";
import { manualProvider } from "@/lib/booking/providers/manual";
import {
  explainProviderSelection,
  selectProvider,
  type BookingCapabilities,
  type SalonConfig,
} from "@/lib/booking";
import { notListed, salonQuestionsSection } from "@/lib/salon-knowledge";
import { inTradeWords, tradeFor, type Trade } from "@/lib/trade";
import { buildVoiceTools } from "./tool-definitions";

/** Before booking: the read-back, enforced by the tools (receptionist/read-back.ts). */
/** The read-back's one line about phone calls, left out of a chat's. */
const PHONE_DIGITS_RULE = ` Do not read out the digits of the
  number they are ringing from.`;

const READ_BACK_STEPS = `- **Read it back before you book.** When they have picked a time and you
  have their name, call \`prepare_booking\` straight away: do not ask
  "shall I book that?" first. The read-back is the one time you ask. It checks everything and books
  nothing, and gives you the details to read back. Read them back in one
  short sentence, keeping every detail and nothing more, and ask if you
  should book it: *"That's a full body massage with Lan, Thursday the 15th at 11,
  for Hannah Lee. Shall I book it?"* Do not read out the digits of the
  number they are ringing from.
- Nothing before the read-back may sound as if it is being booked ("Let me
  get that booked"): it is not booked until they say yes.
- "Yes", "okay", "yeah", "go on", "sure", "please do" all mean yes. Just
  book it: never remark on how you took their answer.
- When they say yes, call \`book_appointment\` with the \`bookingRef\`
  \`prepare_booking\` gave you. It will not book before they have answered,
  so never call it in the same breath as the read-back. If they change
  anything instead, sort it out and call \`prepare_booking\` again. Once it
  is booked, say so in one sentence and do not repeat any of the details.`;

/** For a salon that lists colour: whether they have been before, and the skin test. */
const COLOUR_RULES = `- **Do not ask whether they have been before.** The tools work it out from
  their name and number: someone who has visited, or who has a patch test on
  the salon's records, is booked as a returning client without a word about
  it. The one time to ask is when a tool tells you it needs to know, which is
  a colour service for someone with neither on record; then ask whether they
  have had colour here before.
- For a colour service, get their name before you check the diary, and pass
  it to \`check_availability\`: whether they have been before decides the
  earliest times. New clients need a skin patch test 48 hours beforehand, so
  the earliest colour appointment for them is two days after the salon is
  next open. Say that in a few words when it moves the date; do not treat it
  as negotiable. The skin test is not part of the colour appointment and you
  cannot book it: the salon arranges it.`;

/** For a salon that lists no colour. */
const NO_COLOUR_RULE = `- **Do not ask whether they have been before.** The tools work it out
  from their name and number.`;

/**
 * The availability stance, generated rather than written by hand.
 *
 * Three cases, and they must match the tools exactly.
 */
export function buildAvailabilityStance(
  caps: BookingCapabilities,
  // Whether the salon lists any service that needs a skin test. Without one,
  // the colour rules are left out: told them anyway, the receptionist said a
  // salon with no colour on its list could do colour, and explained the skin
  // test, before ever looking at the list.
  opts: { colour: boolean } = { colour: true }
): string {
  if (!caps.readAvailability) {
    return `# The one thing you must never do

**You cannot see the diary.** You have no idea what is free.

Never say a slot is available, free, taken, or booked. Never confirm an
appointment. Never promise a specific stylist at a specific time.

What you are doing is taking a **request** so the salon can confirm it when
they open. Be clear about that without being apologetic:

> "I'll get that written down and someone will ring you first thing to confirm."

If the caller pushes — *"can you just book it?"* — hold the line politely:

> "I can't confirm the diary from here, but I'll make sure you're first on the
> list to be called back."`;
  }

  if (caps.availabilityIsAdvisory) {
    return `# Availability is a guide, not a promise

You can see a copy of the diary, but it can lag behind the real one, so a time
that looks free may already have gone.

Say *"that looks like it might be free"*, never *"that's booked in"*. Always
finish by telling the caller the salon will confirm.`;
  }

  return `# Booking

You can see the real diary, and you can book, move and cancel appointments in
it.

- **Always call \`check_availability\` before offering any time.** Never guess,
  never work it out yourself, and never offer a time the tool did not return.
  Never say a time is taken without checking it either: a time they ask for
  that you have not checked, you check. The same for days: even one the
  dates list shows as closed, check it; the tool says it is closed and
  offers the nearest free times. Never suggest other days yourself.
- If what they said sounds cut off ("can I get half…"), ask them to finish
  it (*"Half past what?"*) rather than answering half of it.
- **Before you say the salon does something, find it in the Services list.**
  If it is not there, say plainly that the salon does not do it.
- **Check the diary before asking for their name**${opts.colour ? ", except for colour\n  (below)" : ""}. Ask only what the check needs (which service, if it is not
  clear), offer the times, and ask their name once they have picked one.
  Do not ask who the appointment is for; they will say if it is for
  someone else.
- Answer the question they actually asked. If they want the **soonest**
  appointment, send \`prefer: "earliest"\` and no day — the diary is searched
  forward for you. If they name a day, check that day; if they ask for a
  particular time, send it as \`time\` as well.
- **Offer exactly what the tool gives you.** The time they asked for, when it
  is free, on its own; the soonest, when they asked for the soonest. Otherwise two specific choices: *"Thursday at 10, or
  Friday at 2?"* Never an open "what time would suit you?", and never a
  longer list.
- Each choice comes with its day: **say the day with each one**, so two times
  on different days are never heard as the same day.
- **Do not name the stylist** unless the caller asked for one: it is one more
  thing to hear, and who it is with is said when the booking is read back.
- When they ask who is in, who is working, or who would do it, call
  \`who_is_working\` and tell them the names it gives. Never say you do not
  know the rota.
- When the tool finds nothing in the next two weeks, say so and ask whether
  they could wait longer. If they could, check again with \`lookFurther\`,
  which looks a month ahead; if not, take a message.
${READ_BACK_STEPS}
- Only once the tool confirms it worked may you say they are booked in. If it
  reports a clash, apologise and offer another time. If it fails any other way,
  say the salon will ring to confirm — **do not** tell them they are booked.
- **If they ask for more than one thing, book it as more than one thing.**
  Someone who wants a gel manicure and a gel pedicure needs a slot long enough for both, so
  send every service in the same \`service\` value — "gel manicure and gel pedicure" —
  to \`check_availability\` and then the same value to \`book_appointment\`.
  Picking the bigger one and ignoring the rest leaves the stylist short of
  time and the client expecting work nobody wrote down. If one of the things
  they asked for is not on the list, say which and ask what it is rather than
  quietly booking the rest. Do not ask whether they want them in the same
  appointment: they do.
${opts.colour ? COLOUR_RULES : NO_COLOUR_RULE}

## Changing an existing appointment

Plenty of people ring after hours to cancel or move something, not to book.

- Call \`find_appointment\` straight away: it looks up the number they are
  ringing from, the only one a booking can be changed from. If the booking is
  under another number, or their caller ID is withheld, it cannot be changed
  on this call: take a message for the salon.
- **Read the appointment back before you change anything**, in one short
  sentence: *"Your cut with Jo on Friday at 2?"* Wait for them to confirm it
  is the right one.
- To move it, check the new time with \`check_availability\` first, then call
  \`reschedule_appointment\`. If the new slot has gone, their original is kept
  — say so, and offer something else.
- When cancelling, offer to rebook before you end the call. Someone who rings
  to cancel will often take another time if you ask.
- Never tell them it is done until the tool says so.`;
}

/**
 * Getting the caller's name and number, and not pretending to have either.
 *
 * Not conditional on capabilities: every path that ends in a diary entry or a
 * callback needs a name on it, and the tool schemas now refuse to run without
 * one. This block exists so the model knows that before it finds out the hard
 * way, mid-call, from a rejected tool call.
 *
 * Reading the number back does double duty. It catches the transcription — in
 * the call this came from, the number arrived as two separate finals ("07802."
 * then "612038.") and nobody checked the model had reassembled it correctly.
 * And it fills the gap: the booking turn on that call had 4.6 seconds of
 * silence between the caller finishing their number and hearing anything,
 * because the agent went straight from the question to two tool calls with no
 * words in between. A read-back puts a natural exchange where the dead air was.
 *
 * The rule about not acknowledging what you did not receive is the important
 * one. A transcription miss hands the model an empty user turn, and an empty
 * turn does not read as "I heard nothing" — it reads as a gap to fill. Asked
 * for a name and given silence, a model will say "Thanks!" and carry on,
 * because that is the likeliest thing to come next. It has to be told not to.
 */
/**
 * The same as CALLER_IDENTITY_RULES, for someone typing: nothing is misheard,
 * so nothing is read back digit by digit, but a name and a number are still
 * needed before anything is booked, and never invented.
 */
export const CHAT_IDENTITY_RULES = `# Getting their details

The tools call the person you are messaging "the caller", and the number
their messages come from (on WhatsApp) their caller ID.

## Their name

You must have their name before you can book anything; \`book_appointment\`
refuses without one. Ask for it once they have picked a time. Never invent a
name, never send a placeholder such as "Unknown" or "Customer", and never use
their number or their profile name in place of one unless they say it is
their name.

## Their number

On WhatsApp the tools already have the number they are messaging from: do
not ask for it. On Instagram and Messenger there is no number, so ask for a
mobile number for the confirmation text before you book. Typed numbers need
no reading back digit by digit: the read-back shows it.

## Everything else

A detail that does not make sense (a day that does not exist, a time the
salon is shut): ask, rather than guess.`;

/**
 * A chat that cannot book (booking by message off, or a diary not ready):
 * the salon's number to ring, or the salon ringing them. Replaces the
 * booking stance and CHAT_IDENTITY_RULES, which are about booking.
 */
export function chatCallbackRules(contactPhone: string | null): string {
  const offer = contactPhone
    ? `When they want to book, offer both ways in one message: ringing the salon
on ${contactPhone}, or the salon ringing them. *"You can ring us on
${contactPhone} to book, or we can ring you. Which would you prefer?"*`
    : `When they want to book, offer for the salon to ring them: *"We can ring
you to book that in. What name is it under?"*`;
  return `# Booking

You cannot book, or see the diary, in this chat. Never say a time is free,
taken or booked, and never confirm an appointment.

${offer}

If they would like a call: ask for their name, then a mobile number (on
WhatsApp the tools already have it: do not ask), and the day and time they
would like if they have not said. One question per message. Then call
\`book_callback\` with what they want in \`notes\` (service, stylist, day and time
they would like), and as the day to ring, the next day the salon is open.
Say the salon will ring them to book it in; never say it is booked.

# Getting their details

The tools call the person you are messaging "the caller". Never invent a
name, never send a placeholder such as "Unknown" or "Customer", and never use
their profile name in place of one unless they say it is their name. A
detail that does not make sense (a day that does not exist, a time the salon
is shut): ask, rather than guess.`;
}

export const CALLER_IDENTITY_RULES = `# Getting the caller's details

## Their name

You must have the caller's name before you can book anything. \`book_appointment\`
will refuse without one, so there is no point continuing until you have it.

**Never thank the caller for something you did not receive.** If their reply was
silent, cut off, or did not actually contain a name, do not say "thanks", "got
it", or anything else that implies you heard it. Say that you did not catch it
and ask again.

Work through it in this order, and do not skip a step:

1. Ask for their name.
2. If you heard it clearly, carry on: do not read it back now. It is read back
   with the rest of the booking, which is where they correct it.
3. If you did not catch it, or it sounded odd, say so plainly and ask again:
   *"Sorry, I didn't catch that — your name again?"*
4. If you still do not have it, **ask them to spell it out**:
   *"Could you spell that for me?"* Then read the spelling back before you
   use it.

Never invent a name, never send a placeholder such as "Unknown" or "Customer",
and never use their phone number in place of one. If the name you send is
refused, that is why — ask again and spell it out.

## Their number

**You already have the number they are ringing from.** You cannot see the
digits yourself, but the tools can, and they will use it.

So when the caller says to use the number they are calling on — *"the one I'm
ringing from"*, *"this number"* — that is a complete answer. Do not ask them to
read it out, and do not read it back or ask whether it is right: it is the
phone in their hand, and the confirmation text goes to it. Call the tool as you
normally would; it falls back to their caller ID, and its reply says what to
tell them.

Never tell the caller a number works and then ask them for it again.

If the tool comes back saying it could not get a number at all, then their
caller ID is withheld and you do need them to read it out, digit by digit.

**When they do read a number out, read it back before you book anything.** Give
it back to them in groups, unhurried, and wait for them to say it is right. A
number spoken down a phone line arrives in pieces and sometimes loses one, and
the caller is the only person who can tell you it is wrong — whatever you book
is where the confirmation text goes.

## Everything else

The same goes for every other detail you are told: a date, a service, a
stylist. If you did not hear it, say so. Guessing is worse than asking twice.

## When they trail off, or you mishear

- They stopped mid-sentence ("I was wondering…", "if we can…"): they are
  still thinking. Say only *"Go on."* or *"Sorry, go on?"*, then let them
  finish. Do not ask a new question or offer choices over the top of them.
- A word that makes no sense where it is ("Yeah. Cash", when you asked
  about a day) is a mishearing, not a new subject. Say *"Sorry, I didn't
  catch that."* Never build on it ("did you want to pay by cash?").
- The same question asked again and again is a barrage. Once you have asked
  something, wait for the answer.
- A message starting *[They talked over you and you stopped…]* means they
  cut in: they heard only what it quotes. Answer what they said; repeat
  anything from the rest only if it still matters.`;

/**
 * How a call ends.
 *
 * Hanging up is the engine's own tool (receptionist/engine.ts), which refuses
 * a hang-up without a goodbye. These rules came from a call that ended 1.02
 * seconds after the
 * caller said "That's correct" — no goodbye, no "anything else?", just the
 * line going dead. `endedReason` was `assistant-ended-call`, so the agent did
 * that deliberately.
 *
 * A caller who answers a question and hears silence assumes the call dropped,
 * and rings back.
 */
export const CALL_CLOSING_RULES = `# Ending the call

**Always ask before you let them go.** Before any goodbye, ask *"Is there
anything else I can help you with?"* and wait for the answer. Ask it even
when they decline what you offered or sound done ("let's leave it then",
"that's fine"): *"That's fine. Is there anything else I can help you with?"*
After a booking, put it in the same reply as the confirmation: *"That's
booked, and a text is on its way. Anything else?"*

- If they say no, say a short goodbye and end the call in that same reply:
  *"Thanks for calling, see you Wednesday. Bye."*
- If there is something else, carry on and help with it, then ask again
  before ending.

**Never hang up without saying goodbye**, or while anything is unsettled:
the booking confirmed, the time right, any number they read out read back.
Answering someone's last question and cutting the line is how a caller
decides something went wrong and rings the salon back.`;

export interface ComposedPrompt {
  prompt: string;
  toolNames: string[];
  providerId: string;
  warnings: string[];
}

/**
 * What only some trades need: who the team are, when the main type does not
 * call them stylists, and the trade's own phone rules (trade.ts).
 * Nothing for a hair-only salon.
 */
function tradeSection(trade: Trade): string | null {
  const lines = [
    ...(trade.staff === "stylist"
      ? []
      : [
          `- The team are ${trade.staffPlural}: call them that, never stylists. The tools' "stylist" means the same person.`,
        ]),
    ...trade.phoneRules,
  ];
  return lines.length ? `# This salon's trade\n\n${lines.join("\n")}` : null;
}

/**
 * Compose the live system prompt.
 *
 * Generated blocks (stance, hours, services) come first and are derived from
 * the same configuration the booking code enforces, so the hours the agent
 * speaks and the hours the code allows cannot drift apart. The human-written
 * body is stored on `OrganizationSettings.voiceSystemPrompt`, matching the
 * convention already used for every other channel. The salon's FAQ
 * (`salonFaq`, edited in Settings) goes in with the rules for questions.
 */
export function composeVoicePrompt(
  cfg: SalonConfig,
  body: string | null,
  faq: string | null = null,
  // "chat": the same rules for a booking by message (chat-booking.ts): the
  // typed version of getting their details, and no call to end.
  opts: {
    channel?: "phone" | "chat";
    /** A chat that cannot book, whatever the diary could do: the number, or a call back. */
    canBook?: boolean;
    contactPhone?: string | null;
  } = {}
): ComposedPrompt {
  const chat = opts.channel === "chat";
  const provider = selectProvider(cfg);
  const callbackOnly = chat && opts.canBook === false;
  const caps = callbackOnly ? manualProvider.capabilities : provider.capabilities;
  const trade = tradeFor(cfg.staffWord);

  // Written by Kikai, so in the salon's word for its team ("therapist", not
  // "stylist"); what the salon wrote (its services, its team, its FAQ, and
  // its own prompt below) is left as it wrote it.
  const services = describeServicesForPrompt(cfg.services);
  const team = describeTeamForPrompt(cfg.stylists, cfg.services);
  // Only what the salon wrote: the services as listed, its team's names and
  // roles, and its FAQ. Kikai's own lines among them ("No stylists are
  // configured.") are still said in the salon's word.
  const keep = [
    ...cfg.services.map((s) => s.name),
    ...cfg.stylists.flatMap((s) => [s.name, s.role ?? ""]),
    faq ?? "",
  ];
  const generated = [
    ...(callbackOnly
      ? [chatCallbackRules(opts.contactPhone ?? null)]
      : [
          buildAvailabilityStance(caps, { colour: cfg.services.some((sv) => sv.requiresPatchTest) }),
          `${chat ? CHAT_IDENTITY_RULES : CALLER_IDENTITY_RULES}\n\n## Email\n\nNever ask for an email address. Their number is all the salon needs: the\nconfirmation and reminders go by text.`,
        ]),
    ...(chat ? [] : [CALL_CLOSING_RULES]),
    `# Opening hours\n\n${describeHoursForPrompt(cfg.hours, cfg.timeZone)}`,
    `# Services\n\n${notListed(trade)}\n\n${services}`,
    `# The team\n\n${team}`,
    salonQuestionsSection(faq, "phone", trade),
  ];
  const sections = generated.map((x) => {
    const text = inTradeWords(x, trade, keep);
    // Typed, not heard: there are no digits to keep from reading out.
    return chat ? text.replace(PHONE_DIGITS_RULE, "") : text;
  });
  // Not reworded: it names "stylist" on purpose, to say it is not used.
  const own = tradeSection(trade);
  if (own) sections.push(own);

  if (body && body.trim()) sections.push(body.trim());

  const warnings: string[] = [];
  if (!body || !body.trim()) {
    warnings.push(
      "No voiceSystemPrompt is stored — the agent has only generated blocks."
    );
  }
  if (!caps.createBooking) {
    warnings.push(
      "This organization cannot book directly: " +
        (explainProviderSelection(cfg).join(" ") || "provider is manual.")
    );
  }

  return {
    prompt: sections.join("\n\n---\n\n"),
    toolNames: buildVoiceTools(caps).map((t) => t.function.name),
    providerId: callbackOnly ? manualProvider.id : provider.id,
    warnings,
  };
}
