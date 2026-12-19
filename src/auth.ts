import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google, { type GoogleProfile } from "next-auth/providers/google";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import { clientIp, loginThrottle } from "@/lib/login-throttle";
import { isPendingSignup, isTenantRole } from "@/lib/tenant-roles";
import { authLogger } from "@/lib/auth-logger";
import { GOOGLE_INTENT_COOKIE, googleFailUrl, googleSignIn, readGoogleIntent } from "@/lib/google-sign-in";
import { googleEnabled } from "@/lib/google-enabled";
import { notifyKikai } from "@/lib/notify";
import { linkOrigin } from "@/lib/app-origin";

/** Too many wrong passwords; the login page says so instead of "invalid". */
class TooManyAttempts extends CredentialsSignin {
  code = "too_many_attempts";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt" },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        const email = String(credentials?.email || "")
          .toLowerCase()
          .trim();
        const password = String(credentials?.password || "");
        if (!email || !password) return null;

        const ip = clientIp(request.headers);
        if (!loginThrottle.allowed(email, ip)) throw new TooManyAttempts();

        const user = await prisma.user.findUnique({
          where: { email },
          select: {
            id: true,
            email: true,
            name: true,
            passwordHash: true,
            organizationId: true,
            role: true,
            sessionVersion: true,
            emailVerified: true,
            organization: { select: { name: true } },
          },
        });

        const ok = Boolean(user?.passwordHash) && (await verifyPassword(password, user!.passwordHash!));
        if (!user || !ok) {
          loginThrottle.fail(email, ip);
          return null;
        }
        loginThrottle.succeed(email, ip);
        // A withdrawn role (stylist logins) cannot sign in at all.
        if (!isTenantRole(user.role || "member")) return null;
        // Nor a login whose salon was deleted (isLeftoverLogin in
        // lib/invitations): it has nothing to sign in to. Except a salon
        // signing itself up that has not typed in its code yet: it signs in
        // to the code screen (/confirm-email) and nowhere else (tenant.ts).
        if (!user.organizationId && user.role !== "superAdmin" && !isPendingSignup(user)) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          organizationId: user.organizationId,
          organizationName: user.organization?.name || null,
          role: user.role,
          sessionVersion: user.sessionVersion,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any;
      },
    }),
    // "Continue with Google", only once AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET
    // are set (README, "Sign in with Google"). Which login it is, and what
    // it may make, is src/lib/google-sign-in.ts, in signIn below.
    ...(googleEnabled() ? [Google] : []),
  ],
  callbacks: {
    async signIn({ account, profile }) {
      if (account?.provider !== "google") return true;
      const jar = await cookies();
      const intent = readGoogleIntent(jar.get(GOOGLE_INTENT_COOKIE)?.value);
      try {
        jar.delete(GOOGLE_INTENT_COOKIE);
      } catch {
        // Short-lived anyway (ten minutes).
      }
      const p = (profile ?? {}) as Partial<GoogleProfile>;
      const r = await googleSignIn({ email: p.email, verified: p.email_verified, name: p.name, intent });
      if (!r.ok) return googleFailUrl(intent, r.code);
      if (r.madeSalon) {
        const origin = linkOrigin(process.env.AUTH_URL ?? "");
        void notifyKikai({
          subject: `A salon signed up (${r.email})`,
          lines: [`${r.email} signed up with Google and is on the 14-day free trial, setting the salon up now.`],
          button: "Open the salon in Admin",
          url: `${origin}/admin/organizations/${r.madeSalon}`,
        }).catch(() => {});
      }
      return true;
    },
    async jwt({ token, user, account, trigger }) {
      // The page asked for the session to be read again (useSession's
      // update()): the salon was just made, or renamed, so the cookie learns
      // its salon without signing in again. Read from the database, never
      // from what the page sent.
      if (trigger === "update" && token.userId) {
        const fresh = await prisma.user.findUnique({
          where: { id: token.userId as string },
          select: { name: true, organizationId: true, role: true, sessionVersion: true, organization: { select: { name: true } } },
        });
        if (fresh && fresh.sessionVersion === (token.sessionVersion ?? 0)) {
          token.name = fresh.name;
          token.organizationId = fresh.organizationId;
          token.organizationName = fresh.organization?.name || null;
          token.role = (fresh.role || "member") as NonNullable<typeof token.role>;
        }
        return token;
      }
      // Signed in with Google: the token is the Kikai login signIn above found
      // or made for the address, read from the database, not Google's ids.
      if (user && account?.provider === "google") {
        const email = String(user.email ?? "").toLowerCase().trim();
        const found = email
          ? await prisma.user.findUnique({
              where: { email },
              select: { id: true, name: true, organizationId: true, role: true, sessionVersion: true, organization: { select: { name: true } } },
            })
          : null;
        if (!found) return null;
        token.userId = found.id;
        token.name = found.name;
        token.organizationId = found.organizationId;
        token.organizationName = found.organization?.name || null;
        token.role = (found.role || "member") as NonNullable<typeof token.role>;
        token.sessionVersion = found.sessionVersion;
        return token;
      }
      if (user) {
        const u = user as typeof user & {
          organizationId?: string | null;
          organizationName?: string | null;
          role?: string;
          sessionVersion?: number;
        };
        token.userId = u.id;
        token.organizationId = u.organizationId || null;
        token.organizationName = u.organizationName || null;
        token.role = (u.role || "member") as NonNullable<typeof token.role>;
        token.sessionVersion = u.sessionVersion ?? 0;
      }
      return token;
    },
    async session({ session, token }) {
      return {
        ...session,
        user: {
          ...session.user,
          id: (token.userId as string) || session.user.id,
          organizationId: (token.organizationId as string | null) || null,
          organizationName:
            (token.organizationName as string | null) || null,
          role:
            (token.role as "member" | "admin" | "superAdmin") || "member",
          // Sessions from before this was recorded count as the first.
          sessionVersion: token.sessionVersion ?? 0,
        },
      };
    },
  },
  pages: { signIn: "/login" },
  // A wrong password is a warning, not a Sentry error (auth-logger.ts).
  logger: authLogger,
});
