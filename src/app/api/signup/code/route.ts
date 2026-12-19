import { NextRequest, NextResponse, after } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { isCurrentSession } from "@/lib/session-version";
import { clientIpFromHeaders, rateLimit } from "@/lib/rate-limit";
import { cancelPendingSignup, confirmSignup, pendingSignup, sendSignupCode, type SignupFail } from "@/lib/signup";
import { notifyKikai } from "@/lib/notify";
import { linkOrigin } from "@/lib/app-origin";

/**
 * The code screen (/confirm-email), for a login that signed up and has not
 * typed in its code yet (src/lib/signup.ts). Signed in, but not through
 * requireTenant, which refuses such a login everywhere else.
 *
 *   GET     the address the code went to, and when another can be sent
 *   POST    send another code
 *   PUT     { code }: confirm. Makes the salon; the page then refreshes its
 *           session (which learns the salon) and goes on to onboarding.
 *   DELETE  "Change email": the login goes, and the page signs out.
 */

async function signedIn(): Promise<string | NextResponse> {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { sessionVersion: true } });
  if (!user || !isCurrentSession(session.user.sessionVersion, user.sessionVersion)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return session.user.id;
}

function fail(r: SignupFail) {
  return NextResponse.json({ error: r.error, code: r.code, left: r.left }, { status: r.status });
}

export async function GET() {
  const userId = await signedIn();
  if (userId instanceof NextResponse) return userId;
  const pending = await pendingSignup(userId);
  // Confirmed already (another tab, or the back button): on to the salon.
  if (!pending) return NextResponse.json({ confirmed: true });
  return NextResponse.json({ confirmed: false, ...pending });
}

export async function POST() {
  const userId = await signedIn();
  if (userId instanceof NextResponse) return userId;
  const r = await sendSignupCode(userId);
  return r.ok ? NextResponse.json({ ok: true }) : fail(r);
}

export async function PUT(req: NextRequest) {
  const userId = await signedIn();
  if (userId instanceof NextResponse) return userId;
  // Each code allows a few guesses (MAX_ATTEMPTS); this bounds them across
  // codes and logins from one address too.
  if (!rateLimit("signup-code", clientIpFromHeaders(req.headers), { tokens: 30, refillPerSecond: 1 / 120 }).allowed) {
    return NextResponse.json({ error: "Too many tries. Wait a while and try again.", code: "tooMany" }, { status: 429 });
  }
  const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const r = await confirmSignup(userId, body?.code);
  if (!r.ok) return fail(r);
  const origin = linkOrigin(req.nextUrl.origin);
  after(() =>
    notifyKikai({
      subject: `A salon signed up (${r.email})`,
      lines: [`${r.email} signed up on their own, confirmed their email and is on the 14-day free trial, setting the salon up now.`],
      button: "Open the salon in Admin",
      url: `${origin}/admin/organizations/${r.organizationId}`,
    }).catch(() => {})
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE() {
  const userId = await signedIn();
  if (userId instanceof NextResponse) return userId;
  await cancelPendingSignup(userId);
  return NextResponse.json({ ok: true });
}
