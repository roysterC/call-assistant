/**
 * In-memory token-bucket rate limiter with periodic cleanup.
 *
 * Buckets are keyed by an arbitrary string (session id, IP, phone number,
 * etc.). Each key gets its own bucket; exhausting it returns `allowed:false`
 * with a hint of how long until the next token refills.
 *
 * Per-process only — if you run multiple Node instances behind a load
 * balancer the limits will be per-instance. Good enough to stop a single
 * spammer; not a substitute for a distributed limiter (Redis, Upstash) if
 * this app ever scales horizontally.
 *
 * The previous implementation (`src/app/api/website-chat/message/route.ts`)
 * never evicted buckets — each new sessionId leaked a Map entry forever.
 * This module sweeps every 5 minutes and drops any bucket that has filled up
 * again: a new one would start just as full, so nothing is forgotten. (It
 * used to drop any left alone for 15 minutes, which reset a limit of "one
 * every half hour" to a full bucket each time.)
 */

import { clientIp, networkOf } from "@/lib/client-ip";

interface RateLimitResult {
  allowed: boolean;
  retryAfterMs?: number;
}

interface RateLimitOptions {
  /** Max tokens in the bucket (burst size). Default 10. */
  tokens?: number;
  /** Tokens added per second as the bucket refills. Default 1. */
  refillPerSecond?: number;
}

interface Bucket {
  tokens: number;
  lastRefill: number;
  /** When it will be full again if left alone. */
  fullAt: number;
}

// Single global Map keyed by namespace+key so different endpoints don't
// stomp each other's buckets.
const buckets = new Map<string, Bucket>();

const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

// Guarded so tests / hot-reload don't set multiple intervals.
let sweepTimer: ReturnType<typeof setInterval> | null = null;
function ensureSweep(): void {
  if (sweepTimer !== null) return;
  sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) {
      if (bucket.fullAt <= now) buckets.delete(key);
    }
  }, CLEANUP_INTERVAL_MS);
  // Don't block the Node event loop from exiting (tests, graceful shutdown).
  sweepTimer.unref?.();
}

/**
 * Take one token from the bucket identified by `namespace:key`.
 * `namespace` is just a string prefix to isolate limiter scopes — e.g.
 * "whatsapp-webhook" vs "website-chat".
 */
export function rateLimit(
  namespace: string,
  key: string,
  options: RateLimitOptions = {}
): RateLimitResult {
  ensureSweep();

  const tokens = options.tokens ?? 10;
  const refillPerSecond = options.refillPerSecond ?? 1;
  const compositeKey = `${namespace}:${key}`;
  const now = Date.now();

  const bucket = buckets.get(compositeKey) || {
    tokens,
    lastRefill: now,
    fullAt: now,
  };

  // Refill
  const elapsedSeconds = (now - bucket.lastRefill) / 1000;
  bucket.tokens = Math.min(
    tokens,
    bucket.tokens + elapsedSeconds * refillPerSecond
  );
  bucket.lastRefill = now;
  const allowed = bucket.tokens >= 1;
  if (allowed) bucket.tokens -= 1;
  bucket.fullAt = now + ((tokens - bucket.tokens) / refillPerSecond) * 1000;

  if (!allowed) {
    buckets.set(compositeKey, bucket);
    // Time until we have 1 token: (1 - current) / refillPerSecond seconds
    const retryAfterMs = Math.ceil(
      ((1 - bucket.tokens) / refillPerSecond) * 1000
    );
    return { allowed: false, retryAfterMs };
  }

  buckets.set(compositeKey, bucket);
  return { allowed: true };
}

/**
 * The client's address for rate-limit keys (see client-ip.ts): on IPv6 their
 * network, which is what one person has. Requests the proxy says nothing
 * about share one "unknown" key.
 */
export function clientIpFromHeaders(headers: Headers): string {
  const ip = clientIp(headers);
  return ip ? networkOf(ip) : UNKNOWN_CLIENT;
}

export const UNKNOWN_CLIENT = "unknown";
