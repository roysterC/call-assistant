/**
 * The voice server: live audio in and out for our own receptionist.
 *
 * A separate process from the CRM on purpose. A call is a connection held open
 * for minutes; the CRM restarts on every deploy. Kept apart, shipping a change
 * to the diary does not hang up on anyone mid-booking.
 *
 * The browser lab (`/voice/lab`): the CRM signs a short-lived pass, the
 * browser opens a websocket here with it, sends microphone audio up and plays
 * the receptionist's voice as it comes down. The phone line (`/voice/phone`):
 * Twilio streams a real call here, with a pass the CRM's /api/twilio/voice
 * webhook signed for it, and the same receptionist answers.
 *
 *   npx tsx src/voice-server/index.ts
 *
 * Needs, from .env.local / .env: DATABASE_URL, DEEPGRAM_API_KEY,
 * ELEVENLABS_API_KEY and RECEPTIONIST_VOICE_SECRET (the same value the CRM
 * signs passes with), plus an Anthropic key: the salon's own override if it
 * has one, else ANTHROPIC_API_KEY. VOICE_PORT defaults to 4610.
 */

import { config as loadEnv } from "dotenv";
import { initSentry } from "./sentry";
loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });
initSentry();

import http from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import type { AudioEncoding } from "@/lib/receptionist/voice/providers";

const PORT = Number(process.env.VOICE_PORT || 4610);
const HOST = process.env.VOICE_HOST || "127.0.0.1";
const MAX_LAB_CALLS = 5;
const MAX_PHONE_CALLS = 20;
const MAX_CALL_MS = 15 * 60 * 1000;
const MAX_DICTATIONS = 20;
const MAX_DICTATION_MS = 5 * 60 * 1000;
const FAKES = process.env.VOICE_FAKES === "1" && process.env.NODE_ENV !== "production";

async function main() {
  // Imported after the environment is loaded: these read it at import time.
  const { prisma } = await import("@/lib/prisma");
  const { receptionistApiKey, startReceptionist } = await import("@/lib/receptionist/session");
  const { verifyVoicePass } = await import("@/lib/receptionist/voice/token");
  const { VoiceCall } = await import("@/lib/receptionist/voice/call");
  const { recordUsage } = await import("@/lib/usage/record");
  const { speechToText, ElevenLabsTts, labVoiceRate, FLUX_DEFAULTS } = await import("@/lib/receptionist/voice/providers");
  const { salonKeyterms } = await import("@/lib/receptionist/voice/keyterms");
  const { tradeFor } = await import("@/lib/business-types");
  const { getSalonConfig } = await import("@/lib/booking");
  const { logCall, transcriptOf } = await import("@/lib/receptionist/call-log");
  const { clearFrame, mediaFrames, parseTwilioFrame } = await import("@/lib/twilio-voice");
  const fakes = FAKES ? await import("./fakes") : null;

  const secret = process.env.RECEPTIONIST_VOICE_SECRET ?? "";
  if (!secret) console.warn("[VOICE] RECEPTIONIST_VOICE_SECRET is not set; every connection will be refused.");
  if (FAKES) console.warn("[VOICE] VOICE_FAKES=1: using stand-in model, recogniser and voice.");

  let labCalls = 0;
  let phoneCalls = 0;
  let dictations = 0;
  /** Caller audio received since start: a quick check that microphones are getting through. */
  let audioBytesIn = 0;
  /**
   * The receptionist's voice sent down phone lines since start, and the last
   * thing that went wrong on a call. With audioBytesIn these tell apart the
   * ways a call can fall silent without anyone reading the server's log: no
   * caller audio (the stream), caller audio but nothing sent back (the voice
   * or the recogniser: see the problem), or audio sent back that the caller
   * never heard (the frames).
   */
  let phoneAudioBytesOut = 0;
  let lastPhoneProblem: { at: string; message: string } | null = null;
  /**
   * How long callers waited for each reply on the last few phone turns, in
   * ms, newest last: from the recogniser handing over their last words to the
   * reply's first audio going down the line. The phone network adds its own
   * delay on top, a few hundred ms both ways, which no server can see.
   */
  const phoneReplyMs: number[] = [];
  // Where those replies' time went (receptionist/voice/call.ts, "metrics"),
  // the last 20 of each, so the slow part can be found before anything is
  // tuned. Replies that looked something up first are counted apart: they
  // wait on the diary, and would hide what an ordinary reply costs.
  const phoneReplyParts: Array<{
    endOfTurnMs: number;
    modelMs: number | null;
    sentenceMs: number | null;
    voiceMs: number | null;
    lookup: boolean;
    startedEarly: boolean;
    tokens: { cacheRead: number; cacheWrite: number; uncached: number } | null;
  }> = [];
  const notePhoneProblem = (message: string) => {
    lastPhoneProblem = { at: new Date().toISOString(), message: problemForHealth(message) };
  };

  const server = http.createServer((req, res) => {
    if (req.url === "/voice/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      // activeCalls is what the deploy waits on before restarting this
      // server, so a deploy never hangs up on a caller.
      res.end(
        JSON.stringify({
          ok: true,
          activeCalls: phoneCalls + labCalls + dictations,
          phoneCalls,
          labCalls,
          dictations,
          audioBytesIn,
          phoneAudioBytesOut,
          lastPhoneProblem,
          phoneReplyMs,
          phoneReplyMedianMs: median(phoneReplyMs),
          phoneReplyBreakdown: replyBreakdown(phoneReplyParts),
          fakes: FAKES,
        })
      );
      return;
    }
    res.writeHead(404).end();
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", "http://voice.local");
    // A real call from Twilio. Its pass comes in the stream's first message,
    // not the URL: Twilio cannot add query parameters to a stream.
    if (url.pathname === "/voice/phone") {
      wss.handleUpgrade(req, socket, head, (ws) => {
        void runPhoneCall(ws).catch((err) => {
          console.error("[VOICE] phone call failed:", err);
          notePhoneProblem(`call failed: ${err instanceof Error ? err.message : String(err)}`);
          ws.close(1011, "call failed");
        });
      });
      return;
    }
    if (url.pathname !== "/voice/lab" && url.pathname !== "/voice/dictate") return socket.destroy();
    const dictate = url.pathname === "/voice/dictate";
    const pass = verifyVoicePass(url.searchParams.get("token") ?? "", secret);
    wss.handleUpgrade(req, socket, head, (ws) => {
      // A refused pass is still answered over the socket, with the reason:
      // a browser cannot read the status of a failed upgrade, so a bare 401
      // only ever reached the page as "lost the connection".
      if (!pass) {
        const reason = secret
          ? "The voice server refused the pass. The CRM and the voice server need the same RECEPTIONIST_VOICE_SECRET; restart both after changing it."
          : "The voice server has no RECEPTIONIST_VOICE_SECRET. Add it to .env and restart call-assistant-voice.";
        console.warn(`[VOICE] refused a pass: ${secret ? "did not verify" : "no secret set"}`);
        sendJson(ws, { type: "error", message: reason });
        return ws.close(4401, "pass refused");
      }
      // A pass opens what it was issued for: a stylist's dictation pass must
      // not open a lab call, which is the owner's.
      if (dictate !== (pass.purpose === "dictate") || pass.purpose === "phone") {
        sendJson(ws, { type: "error", message: "That pass is for something else. Try again." });
        return ws.close(4403, "wrong pass");
      }
      if (dictate) {
        void runDictation(ws, pass).catch((err) => {
          console.error("[VOICE] dictation failed:", err);
          sendJson(ws, { type: "error", message: `Listening could not start: ${err instanceof Error ? err.message : String(err)}` });
          ws.close(4500, "dictation failed");
        });
        return;
      }
      // "phone" carries audio both ways as the phone line will, 8kHz mu-law,
      // so the lab sounds and is transcribed the way a caller's call will be.
      const sound = url.searchParams.get("sound") === "phone" ? "phone" : "clear";
      void runLabCall(ws, pass, sound).catch((err) => {
        console.error("[VOICE] lab call failed:", err);
        sendJson(ws, {
          type: "error",
          message: `The call could not start: ${err instanceof Error ? err.message : String(err)}`,
        });
        ws.close(4500, "call failed");
      });
    });
  });

  /**
   * Booking by voice: speech in, words out, nothing spoken back. The words go
   * to the browser as they are heard, and each finished sentence as an
   * utterance, which the browser sends to the CRM's /api/voice-booking.
   */
  async function runDictation(ws: WebSocket, pass: { organizationId: string }) {
    if (dictations >= MAX_DICTATIONS) {
      sendJson(ws, { type: "error", message: "Too many people dictating at once. Try again shortly." });
      return ws.close();
    }
    if (!FAKES && !process.env.DEEPGRAM_API_KEY) {
      sendJson(ws, { type: "error", message: "The voice server is missing DEEPGRAM_API_KEY." });
      return ws.close();
    }
    // People start talking the moment they tap. Anything that arrives while
    // the recogniser is still connecting is held and passed on once it is,
    // rather than dropped with the first words of the booking in it.
    const early: Array<{ data: Buffer; isBinary: boolean }> = [];
    let heldBytes = 0;
    const hold = (data: Buffer, isBinary: boolean) => {
      heldBytes += data.length;
      if (heldBytes < 512 * 1024) early.push({ data, isBinary });
    };
    ws.on("message", hold);
    const [cfg, settings] = await Promise.all([
      getSalonConfig(pass.organizationId),
      prisma.organizationSettings.findUnique({ where: { organizationId: pass.organizationId }, select: { businessName: true } }),
    ]);
    const encoding = { kind: "pcm16", sampleRate: 16000 } as const;
    const fakeStt = fakes ? new fakes.FakeStt() : null;
    const stt =
      fakeStt ??
      speechToText(process.env.DEEPGRAM_API_KEY!, encoding, {
        model: process.env.DEEPGRAM_MODEL || undefined,
        // More patient than on a call: someone dictating pauses to think
        // between the name and the time, and that is not the end of what they
        // want. Nothing is started early on a dictation, so no eager ends.
        flux: { ...fluxSettings(), eotThreshold: fluxSettings().eotThreshold ?? 0.85, eagerEotThreshold: null },
        language: process.env.DEEPGRAM_LANGUAGE || undefined,
        endpointingMs: Number(process.env.DICTATION_ENDPOINTING_MS) || 700,
        keyterms: salonKeyterms({ businessName: settings?.businessName, stylists: cfg.stylists, services: cfg.services, trade: tradeFor(cfg.businessTypes, cfg.staffWord) }),
      });
    if (ws.readyState !== ws.OPEN) return;

    let finals: string[] = [];
    let interim = "";
    let bytes = 0;
    const startedAt = Date.now();
    const handlers = {
      onInterim: (text: string) => {
        interim = text;
        sendJson(ws, { type: "heard", text: [...finals, text].join(" ") });
      },
      onFinal: (text: string) => {
        finals.push(text);
        interim = "";
        sendJson(ws, { type: "heard", text: finals.join(" ") });
      },
      onEndOfTurn: () => flush(),
      onError: (err: Error) => sendJson(ws, { type: "error", message: `Speech recognition: ${err.message}` }),
      // Dropped mid-dictation: one more try, then say so.
      onClose: () => {
        void stt
          .open(handlers)
          .then((again) => (stream = again))
          .catch(() => {
            sendJson(ws, { type: "error", message: "Lost the speech recogniser. Tap the microphone to try again." });
            ws.close();
          });
      },
    };
    let stream = await stt.open(handlers);
    // Closed while connecting: its close event has gone, so nothing would
    // ever close the recogniser or uncount the dictation.
    if (ws.readyState !== ws.OPEN) {
      stream.close();
      return;
    }
    const flush = () => {
      const text = [...finals, interim].join(" ").replace(/\s+/g, " ").trim();
      finals = [];
      interim = "";
      if (text) sendJson(ws, { type: "utterance", text });
    };

    dictations++;
    const limit = setTimeout(() => ws.close(), MAX_DICTATION_MS);
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(limit);
      stream.close();
      dictations--;
      if (!fakes && bytes > 0) {
        void recordUsage(pass.organizationId, {
          source: "desk_voice",
          sessionKey: `dictate:${startedAt}:${Math.random().toString(36).slice(2, 8)}`,
          startedAt: new Date(startedAt),
          durationSeconds: (Date.now() - startedAt) / 1000,
          counts: { sttSeconds: bytes / (encoding.sampleRate * 2) },
        });
      }
    };
    const onMessage = (data: Buffer, isBinary: boolean) => {
      if (isBinary) {
        bytes += data.length;
        audioBytesIn += data.length;
        return stream.send(data);
      }
      let msg: { type?: string; text?: string };
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      // Tapped to stop: whatever was heard so far counts.
      if (msg.type === "stop") {
        flush();
        setTimeout(() => ws.close(), 300);
      }
      if (msg.type === "say" && fakeStt && typeof msg.text === "string") fakeStt.say(msg.text.slice(0, 500));
    };
    ws.off("message", hold);
    ws.on("message", onMessage);
    for (const m of early.splice(0)) onMessage(m.data, m.isBinary);
    ws.on("close", end);
    ws.on("error", end);
    // Ready: the browser shows "Listening" from here.
    sendJson(ws, { type: "hello", fakes: FAKES });
  }

  async function runLabCall(
    ws: WebSocket,
    pass: { organizationId: string; callerNumber: string | null },
    sound: "clear" | "phone"
  ) {
    if (labCalls >= MAX_LAB_CALLS) {
      sendJson(ws, { type: "error", message: "Too many lab calls at once. Try again shortly." });
      return ws.close();
    }
    const settings = await prisma.organizationSettings.findUnique({
      where: { organizationId: pass.organizationId },
      select: { voiceEnabled: true },
    });
    if (!settings?.voiceEnabled) {
      sendJson(ws, { type: "error", message: "The voice agent is switched off for this salon." });
      return ws.close();
    }

    const missing = FAKES
      ? []
      : [
          ...((await receptionistApiKey(pass.organizationId)) ? [] : ["an Anthropic API key"]),
          ...["DEEPGRAM_API_KEY", "ELEVENLABS_API_KEY"].filter((k) => !process.env[k]),
        ];
    if (missing.length) {
      sendJson(ws, { type: "error", message: `The voice server is missing ${missing.join(", ")}.` });
      return ws.close();
    }

    // Clear sound: the microphone comes in at 16kHz, all the recogniser needs,
    // and the voice goes out clearer than that. Phone sound: both ways as the
    // phone line carries them, 8kHz mu-law, so the lab hears and is heard
    // exactly as a caller would be.
    const micEncoding: AudioEncoding =
      sound === "phone" ? { kind: "mulaw8k" } : { kind: "pcm16", sampleRate: 16000 };
    const micBytesPerSecond = micEncoding.kind === "mulaw8k" ? 8000 : micEncoding.sampleRate * 2;
    const voiceEncoding: AudioEncoding =
      sound === "phone"
        ? { kind: "mulaw8k" }
        : { kind: "pcm16", sampleRate: labVoiceRate(process.env.ELEVENLABS_LAB_SAMPLE_RATE) };

    const session = await startReceptionist(pass.organizationId, {
      callerNumber: pass.callerNumber,
      client: fakes ? fakes.fakeModel() : undefined,
    });

    const fakeStt = fakes ? new fakes.FakeStt() : null;
    const stt =
      fakeStt ??
      speechToText(process.env.DEEPGRAM_API_KEY!, micEncoding, {
        model: process.env.DEEPGRAM_MODEL || undefined,
        flux: fluxSettings(),
        language: process.env.DEEPGRAM_LANGUAGE || undefined,
        endpointingMs: process.env.DEEPGRAM_ENDPOINTING_MS ? Number(process.env.DEEPGRAM_ENDPOINTING_MS) : undefined,
        keyterms: session.keyterms,
      });
    const tts = fakes
      ? new fakes.FakeTts(voiceEncoding)
      : new ElevenLabsTts(process.env.ELEVENLABS_API_KEY!, voiceEncoding, {
          voiceId: process.env.ELEVENLABS_VOICE_ID || undefined,
          model: process.env.ELEVENLABS_MODEL || undefined,
          speed: process.env.ELEVENLABS_SPEED ? Number(process.env.ELEVENLABS_SPEED) : undefined,
        });

    const call = new VoiceCall({
      engine: session.engine,
      startEarlyAfterMs: startEarlyAfterMs(),
      listening: normalListening(FLUX_DEFAULTS),
      unfinishedHoldMs: msSetting("RECEPTIONIST_UNFINISHED_HOLD_MS"),
      interruptions: interruptionsSetting(),
      stt,
      tts,
      greeting: session.greeting,
      out: {
        audio: (chunk) => {
          if (ws.readyState === ws.OPEN) ws.send(chunk, { binary: true });
        },
        clear: () => sendJson(ws, { type: "clear" }),
        event: (e) => sendJson(ws, e),
        // The receptionist said goodbye and it has been heard.
        hangup: () => ws.close(1000, "call ended"),
      },
    });

    // The browser may have gone while the call was being set up; its close
    // event has then already fired and would never reach the handler below.
    if (ws.readyState !== ws.OPEN) return;

    // Counted from here, where the close handler that uncounts it is attached
    // in the same tick. The deploy waits on this number before restarting the
    // server, so it must never be left stuck above zero.
    labCalls++;
    const limit = setTimeout(() => ws.close(), MAX_CALL_MS);
    const ping = setInterval(() => ws.ping(), 20_000);
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(limit);
      clearInterval(ping);
      call.close();
      labCalls--;
      // Not written to Call History: lab calls are our tests, not the salon's
      // callers. The phone line logs its calls with logCall(call.outcomes()).
      // What this lab call cost us. Lab usage is never charged to the salon,
      // but it is on our bill, so it is counted.
      if (!fakes) {
        const durationSeconds = (Date.now() - call.startedAt) / 1000;
        // After the last turn has settled, so a reply cut off by the hang-up
        // is counted too; never waiting more than a few seconds for it.
        const settled = Promise.race([call.settled(), new Promise((r) => setTimeout(r, 5000))]);
        void settled.then(() =>
          recordUsage(pass.organizationId, {
            source: "lab_voice",
            startedAt: new Date(call.startedAt),
            durationSeconds,
            counts: {
              model: session.model,
              ...call.tokenUsage(),
              sttSeconds: call.audioBytesIn / micBytesPerSecond,
              ttsCharacters: call.ttsCharacters,
            },
          })
        );
      }
    };

    ws.on("message", (data, isBinary) => {
      if (isBinary) {
        audioBytesIn += (data as Buffer).length;
        return call.audioIn(data as Buffer);
      }
      let msg: { type?: string; text?: string };
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === "hangup") ws.close();
      // Stand-in recogniser only: the page types what it would have heard.
      if (msg.type === "say" && fakeStt && typeof msg.text === "string") fakeStt.say(msg.text.slice(0, 500));
    });
    ws.on("close", end);
    ws.on("error", end);

    sendJson(ws, {
      type: "hello",
      model: session.model,
      keySource: session.keySource,
      fakes: FAKES,
      voice:
        voiceEncoding.kind === "mulaw8k"
          ? { encoding: "mulaw", sampleRate: 8000 }
          : { encoding: "pcm16", sampleRate: voiceEncoding.sampleRate },
      mic: micEncoding.kind === "mulaw8k" ? { encoding: "mulaw", sampleRate: 8000 } : { encoding: "pcm16", sampleRate: 16000 },
      keyterms: session.keyterms.length,
    });
    await call.start();
  }

  /**
   * A real call, streamed by Twilio. Twilio sends "connected", then "start"
   * (with the pass the CRM signed, and the stream's id), then the caller's
   * audio as 8kHz mu-law "media" frames, and "stop" when they hang up. The
   * receptionist's voice goes back the same way, and a "clear" stops what is
   * still queued when the caller talks over it. Closing the stream ends the
   * call.
   */
  async function runPhoneCall(ws: WebSocket) {
    type Start = { streamSid: string; callSid: string; customParameters: Record<string, string> };
    const start = await new Promise<Start | null>((resolve) => {
      const done = (v: Start | null) => {
        clearTimeout(timer);
        ws.off("message", onMessage);
        ws.off("close", onClose);
        resolve(v);
      };
      const onMessage = (data: Buffer, isBinary: boolean) => {
        if (isBinary) return;
        const frame = parseTwilioFrame(data.toString());
        if (frame?.event === "start") done(frame);
      };
      const onClose = () => done(null);
      const timer = setTimeout(() => done(null), 10_000);
      ws.on("message", onMessage);
      ws.on("close", onClose);
    });
    if (!start) return ws.close();

    const pass = verifyVoicePass(start.customParameters.token ?? "", secret);
    if (!pass || pass.purpose !== "phone") {
      console.warn(`[VOICE] refused a phone stream: ${secret ? "the pass did not verify" : "no RECEPTIONIST_VOICE_SECRET"}`);
      notePhoneProblem(secret ? "refused: the pass did not verify" : "refused: no RECEPTIONIST_VOICE_SECRET");
      return ws.close(1008, "pass refused");
    }
    if (phoneCalls >= MAX_PHONE_CALLS) {
      console.warn("[VOICE] refused a phone call: too many at once");
      return ws.close(1013, "busy");
    }
    const missing = FAKES
      ? []
      : [
          ...((await receptionistApiKey(pass.organizationId)) ? [] : ["an Anthropic API key"]),
          ...["DEEPGRAM_API_KEY", "ELEVENLABS_API_KEY"].filter((k) => !process.env[k]),
        ];
    if (missing.length) {
      console.error(`[VOICE] cannot answer a phone call: missing ${missing.join(", ")}`);
      notePhoneProblem(`missing ${missing.join(", ")}`);
      return ws.close(1011, "not configured");
    }

    // The phone network's own sound, both ways.
    const encoding: AudioEncoding = { kind: "mulaw8k" };
    const session = await startReceptionist(pass.organizationId, {
      callerNumber: pass.callerNumber,
      client: fakes ? fakes.fakeModel() : undefined,
    });
    const fakeStt = fakes ? new fakes.FakeStt() : null;
    const stt =
      fakeStt ??
      speechToText(process.env.DEEPGRAM_API_KEY!, encoding, {
        model: process.env.DEEPGRAM_MODEL || undefined,
        flux: fluxSettings(),
        language: process.env.DEEPGRAM_LANGUAGE || undefined,
        endpointingMs: process.env.DEEPGRAM_ENDPOINTING_MS ? Number(process.env.DEEPGRAM_ENDPOINTING_MS) : undefined,
        keyterms: session.keyterms,
      });
    const tts = fakes
      ? new fakes.FakeTts(encoding)
      : new ElevenLabsTts(process.env.ELEVENLABS_API_KEY!, encoding, {
          voiceId: process.env.ELEVENLABS_VOICE_ID || undefined,
          model: process.env.ELEVENLABS_MODEL || undefined,
          speed: process.env.ELEVENLABS_SPEED ? Number(process.env.ELEVENLABS_SPEED) : undefined,
        });

    const send = (frame: string) => {
      if (ws.readyState === ws.OPEN) ws.send(frame);
    };
    let audioOut = 0;
    const call = new VoiceCall({
      engine: session.engine,
      startEarlyAfterMs: startEarlyAfterMs(),
      listening: normalListening(FLUX_DEFAULTS),
      unfinishedHoldMs: msSetting("RECEPTIONIST_UNFINISHED_HOLD_MS"),
      interruptions: interruptionsSetting(),
      stt,
      tts,
      greeting: session.greeting,
      out: {
        audio: (chunk) => {
          if (!audioOut) console.log(`[VOICE] phone call ${start.callSid}: first speech sent`);
          audioOut += chunk.length;
          phoneAudioBytesOut += chunk.length;
          mediaFrames(start.streamSid, chunk).forEach(send);
        },
        clear: () => send(clearFrame(start.streamSid)),
        event: (e) => {
          if (e.type === "metrics" && e.sinceHeardMs !== null) {
            console.log(
              `[VOICE] phone call ${start.callSid}: reply began ${e.sinceHeardMs}ms after their last words ` +
                `(${e.firstAudioMs}ms after the turn ended)`
            );
            phoneReplyMs.push(e.sinceHeardMs);
            if (phoneReplyMs.length > 20) phoneReplyMs.shift();
            phoneReplyParts.push({ ...e.parts, lookup: e.lookup, startedEarly: e.startedEarly, tokens: e.tokens });
            if (phoneReplyParts.length > 20) phoneReplyParts.shift();
            console.log(
              `[VOICE] phone call ${start.callSid}: end of turn ${e.parts.endOfTurnMs}ms, model ${e.parts.modelMs}ms, ` +
                `sentence ${e.parts.sentenceMs}ms, voice ${e.parts.voiceMs}ms${e.lookup ? " (looked something up)" : ""}` +
                (e.startedEarly ? " (started early)" : "") +
                (e.tokens
                  ? `; tokens ${e.tokens.cacheRead} cached, ${e.tokens.cacheWrite} written, ${e.tokens.uncached} uncached`
                  : "")
            );
          }
          if (e.type !== "error") return;
          console.warn(`[VOICE] phone call ${start.callSid}: ${e.message}`);
          notePhoneProblem(e.message);
        },
        // Closing the stream ends the call: nothing follows <Connect>.
        hangup: () => ws.close(1000, "call ended"),
      },
    });

    // Hung up while the call was being set up.
    if (ws.readyState !== ws.OPEN) return;

    phoneCalls++;
    const limit = setTimeout(() => ws.close(), MAX_CALL_MS);
    let ended = false;
    const end = () => {
      if (ended) return;
      ended = true;
      clearTimeout(limit);
      call.close();
      phoneCalls--;
      const endedAt = new Date();
      const durationSeconds = (endedAt.getTime() - call.startedAt) / 1000;
      // After the last turn has settled, so a booking made as they hung up is
      // in the outcome; never waiting more than a few seconds for it.
      const settled = Promise.race([call.settled(), new Promise((r) => setTimeout(r, 5000))]);
      void settled.then(async () => {
        try {
          await logCall(pass.organizationId, {
            callerNumber: pass.callerNumber,
            startedAt: new Date(call.startedAt),
            endedAt,
            outcomes: call.outcomes(),
            transcript: transcriptOf(session.engine.messages),
          });
        } catch (err) {
          console.error("[VOICE] could not log the call:", err);
        }
        if (!fakes) {
          await recordUsage(pass.organizationId, {
            source: "phone",
            sessionKey: start.callSid || undefined,
            startedAt: new Date(call.startedAt),
            durationSeconds,
            counts: {
              model: session.model,
              ...call.tokenUsage(),
              sttSeconds: call.audioBytesIn / 8000,
              ttsCharacters: call.ttsCharacters,
              telephonySeconds: durationSeconds,
            },
          });
        }
      });
    };

    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      const text = data.toString();
      const frame = parseTwilioFrame(text);
      if (frame?.event === "media") {
        audioBytesIn += frame.audio.length;
        return call.audioIn(frame.audio);
      }
      if (frame?.event === "stop") return ws.close();
      // Stand-in recogniser only: a test says what it would have heard.
      if (fakeStt) {
        try {
          const msg = JSON.parse(text) as { event?: string; text?: string };
          if (msg.event === "say" && typeof msg.text === "string") fakeStt.say(msg.text.slice(0, 500));
        } catch {
          // not for us
        }
      }
    });
    ws.on("close", end);
    ws.on("error", end);

    console.log(`[VOICE] phone call ${start.callSid} for ${pass.organizationId}`);
    await call.start();
  }

  server.listen(PORT, HOST, () => console.log(`[VOICE] listening on ${HOST}:${PORT}`));
}

/**
 * An error as /voice/health shows it, which anyone can read: short, and with
 * any run of digits long enough to be a phone number taken out.
 */
function problemForHealth(message: string): string {
  return message.replace(/\+?\d[\d ]{6,}\d/g, "…").slice(0, 200);
}

/**
 * The median of each part of a reply, for ordinary replies and for those that
 * looked something up first, with how many of each the medians are from.
 */
function replyBreakdown(
  parts: Array<{
    endOfTurnMs: number;
    modelMs: number | null;
    sentenceMs: number | null;
    voiceMs: number | null;
    lookup: boolean;
    startedEarly: boolean;
    tokens: { cacheRead: number; cacheWrite: number; uncached: number } | null;
  }>
) {
  const of = (rows: typeof parts) => ({
    replies: rows.length,
    // How many were started early and used: the rest waited for the recogniser.
    startedEarly: rows.filter((r) => r.startedEarly).length,
    endOfTurnMs: median(rows.map((r) => r.endOfTurnMs)),
    modelMs: median(rows.flatMap((r) => (r.modelMs === null ? [] : [r.modelMs]))),
    sentenceMs: median(rows.flatMap((r) => (r.sentenceMs === null ? [] : [r.sentenceMs]))),
    voiceMs: median(rows.flatMap((r) => (r.voiceMs === null ? [] : [r.voiceMs]))),
    // How much of each reply's input came from the cache, as a percentage: low
    // means the model is reading the call afresh, which is what makes it slow.
    cachedPercent: median(
      rows.flatMap((r) => {
        if (!r.tokens) return [];
        const all = r.tokens.cacheRead + r.tokens.cacheWrite + r.tokens.uncached;
        return all ? [Math.round((100 * r.tokens.cacheRead) / all)] : [];
      })
    ),
  });
  return { plain: of(parts.filter((p) => !p.lookup)), lookedUp: of(parts.filter((p) => p.lookup)) };
}

/**
 * RECEPTIONIST_START_EARLY_MS: how long the caller's words stand still before
 * the reply is started early (receptionist/voice/call.ts); "off" never starts
 * early. Unset or unreadable keeps the call's own default.
 */
function startEarlyAfterMs(): number | null | undefined {
  const v = process.env.RECEPTIONIST_START_EARLY_MS?.trim().toLowerCase();
  if (!v) return undefined;
  if (v === "off") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * A wait in milliseconds from the environment: "off" for none, unset or
 * unreadable for the call's own default.
 */
function msSetting(name: string): number | null | undefined {
  const v = process.env[name]?.trim().toLowerCase();
  if (!v) return undefined;
  if (v === "off") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/**
 * Flux's turn settings from the environment (receptionist/voice/providers.ts,
 * FLUX_DEFAULTS): FLUX_EOT_THRESHOLD, FLUX_EAGER_EOT_THRESHOLD ("off" never
 * starts a reply early) and FLUX_EOT_TIMEOUT_MS. Unset keeps the default.
 */
function fluxSettings() {
  const num = (name: string) => {
    const v = Number(process.env[name]);
    return process.env[name]?.trim() && Number.isFinite(v) ? v : undefined;
  };
  const eager = process.env.FLUX_EAGER_EOT_THRESHOLD?.trim().toLowerCase();
  return {
    eotThreshold: num("FLUX_EOT_THRESHOLD"),
    eagerEotThreshold: eager === "off" ? null : num("FLUX_EAGER_EOT_THRESHOLD"),
    eotTimeoutMs: num("FLUX_EOT_TIMEOUT_MS"),
    host: process.env.DEEPGRAM_HOST?.trim().replace(/\/+$/, "") || undefined,
  };
}

/**
 * How a call listens normally, when it is on Flux, so each reply can set how
 * to listen for its answer (VoiceCall's listeningFor). Undefined on Nova-3,
 * which cannot be changed mid-call.
 */
function normalListening(defaults: { eotThreshold: number; eagerEotThreshold: number | null; eotTimeoutMs: number }) {
  const model = process.env.DEEPGRAM_MODEL || "flux-general-en";
  if (!model.startsWith("flux")) return undefined;
  const f = fluxSettings();
  return {
    eotThreshold: f.eotThreshold ?? defaults.eotThreshold,
    eagerEotThreshold: f.eagerEotThreshold === undefined ? defaults.eagerEotThreshold : f.eagerEotThreshold,
    eotTimeoutMs: f.eotTimeoutMs ?? defaults.eotTimeoutMs,
    numerals: false,
  };
}

/**
 * RECEPTIONIST_INTERRUPTIBLE: unset for the default (a caller can cut it off
 * when they mean to, on Flux's StartOfTurn, but not during the read-back,
 * confirmation or goodbye); "off" never; "on" whenever two words are said
 * over it, whatever they are.
 */
function interruptionsSetting(): "real" | "never" | "any" | undefined {
  const v = process.env.RECEPTIONIST_INTERRUPTIBLE?.trim().toLowerCase();
  return v === "off" ? "never" : v === "on" ? "any" : undefined;
}

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(payload));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
