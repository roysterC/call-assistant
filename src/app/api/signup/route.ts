import { NextRequest, NextResponse } from "next/server";
import { clientIpFromHeaders, rateLimit } from "@/lib/rate-limit";
import { createPendingSignup, signUpProblem } from "@/lib/signup";
import { emailAvailable } from "@/lib/email";

/**
 * A salon signing itself up, step 1 (src/lib/signup.ts): an email and a
 * password make a login waiting for its code, and the code is emailed. No
 * login needed, by design (src/proxy.ts). Errors carry a `code` for the page
 * to say in the reader's language. The page then signs in, and the code
 * screen (/confirm-email, /api/signup/code) takes over.
 */
const TOO_MANY = { error: "Too many tries. Wait a while and try again.", code: "tooMany" };

export async function POST(req: NextRequest) {
  const ip = clientIpFromHeaders(req.headers);
  // Tries of any kind: generous, so a few typos never lock a person out.
  if (!rateLimit("signup-try", ip, { tokens: 20, refillPerSecond: 1 / 180 }).allowed) {
    return NextResponse.json(TOO_MANY, { status: 429 });
  }

  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400 });
  // The hidden field: a person never sees it, a bot fills everything.
  if (typeof body.kk_hp === "string" && body.kk_hp.trim()) {
    return NextResponse.json({ error: "Invalid request", code: "invalid" }, { status: 400 });
  }
  const input = { email: body.email, password: body.password, language: body.language };
  const problem = signUpProblem(input);
  if (problem) return NextResponse.json({ error: problem.error, code: problem.code }, { status: problem.status });
  // Without email there is no code to send, so no way in.
  if (!emailAvailable()) {
    return NextResponse.json({ error: "Sign-up is not open on this server.", code: "failed" }, { status: 503 });
  }
  // Codes sent: a few an hour from one address, a wall for a script.
  if (!rateLimit("signup", ip, { tokens: 3, refillPerSecond: 1 / 1200 }).allowed) {
    return NextResponse.json(TOO_MANY, { status: 429 });
  }

  try {
    const r = await createPendingSignup(input);
    if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status });
    return NextResponse.json({ email: r.email }, { status: 201 });
  } catch (error) {
    console.error("[SIGNUP] error:", error);
    return NextResponse.json({ error: "Something went wrong. Try again.", code: "failed" }, { status: 500 });
  }
}
