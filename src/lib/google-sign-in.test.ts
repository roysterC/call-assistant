import { beforeEach, describe, expect, it, vi } from "vitest";

/** Which Kikai login a Google account is, and what it may make, by where the person started. */

const m = vi.hoisted(() => ({
  user: null as null | { id: string; organizationId: string | null; role: string; emailVerified: Date | null },
  update: vi.fn(),
  accept: vi.fn(),
  signUp: vi.fn(),
}));

vi.mock("@/lib/prisma", () => ({
  prisma: { user: { findUnique: vi.fn(async () => m.user), update: m.update } },
}));
vi.mock("@/lib/invitations", async (orig) => ({
  ...(await orig<typeof import("@/lib/invitations")>()),
  acceptInvitation: m.accept,
}));
vi.mock("@/lib/signup", () => ({ signUpWithGoogle: m.signUp }));

import { googleFailUrl, googleSignIn, readGoogleIntent } from "@/lib/google-sign-in";

const NOW = new Date("2026-12-01T10:00:00Z");
const TOKEN = "a".repeat(43);
const google = { email: "Mai@Example.com", verified: true, name: "Mai Tran", now: NOW };

beforeEach(() => {
  m.user = null;
  m.update.mockReset();
  m.accept.mockReset();
  m.signUp.mockReset().mockResolvedValue({ userId: "new", organizationId: "org9" });
});

describe("googleSignIn", () => {
  it("never uses an address Google has not checked", async () => {
    m.user = { id: "u1", organizationId: "org1", role: "admin", emailVerified: NOW };
    expect(await googleSignIn({ ...google, verified: false, intent: { from: "login" } })).toEqual({ ok: false, code: "unverified" });
    expect(await googleSignIn({ ...google, email: "", intent: { from: "login" } })).toEqual({ ok: false, code: "unverified" });
  });

  it("signs in to the login the address has, confirming it, from any page", async () => {
    m.user = { id: "u1", organizationId: "org1", role: "member", emailVerified: null };
    for (const from of ["login", "signup"] as const) {
      expect(await googleSignIn({ ...google, intent: { from } })).toEqual({ ok: true, userId: "u1", email: "mai@example.com" });
    }
    expect(m.update).toHaveBeenCalledWith({ where: { id: "u1" }, data: { emailVerified: NOW } });
    expect(m.signUp).not.toHaveBeenCalled();
  });

  it("makes a salon only from the sign-up page", async () => {
    expect(await googleSignIn({ ...google, intent: { from: "login" } })).toEqual({ ok: false, code: "noAccount" });
    expect(m.signUp).not.toHaveBeenCalled();
    expect(await googleSignIn({ ...google, intent: { from: "signup", language: "vi" } })).toEqual({
      ok: true,
      userId: "new",
      email: "mai@example.com",
      madeSalon: "org9",
    });
    expect(m.signUp).toHaveBeenCalledWith({ email: "mai@example.com", name: "Mai Tran", language: "vi", now: NOW });
  });

  it("confirms a sign-up waiting for its code, wherever they started", async () => {
    m.user = { id: "p", organizationId: null, role: "admin", emailVerified: null };
    expect(await googleSignIn({ ...google, intent: { from: "login" } })).toMatchObject({ ok: true, madeSalon: "org9" });
  });

  it("refuses a login with nothing to sign in to, or a withdrawn role", async () => {
    m.user = { id: "left", organizationId: null, role: "member", emailVerified: NOW };
    expect(await googleSignIn({ ...google, intent: { from: "login" } })).toEqual({ ok: false, code: "cantSignIn" });
    m.user = { id: "old", organizationId: "org1", role: "stylist", emailVerified: NOW };
    expect(await googleSignIn({ ...google, intent: { from: "login" } })).toEqual({ ok: false, code: "cantSignIn" });
  });

  it("joins an invitation only as the address it was sent to", async () => {
    m.accept.mockResolvedValueOnce({ ok: false, code: "googleEmail" });
    expect(await googleSignIn({ ...google, intent: { from: "invite", invite: TOKEN } })).toEqual({ ok: false, code: "inviteEmail" });
    expect(m.accept).toHaveBeenCalledWith(expect.objectContaining({ token: TOKEN, googleEmail: "mai@example.com", name: "Mai Tran" }));

    m.accept.mockResolvedValueOnce({ ok: false, code: "expired" });
    expect(await googleSignIn({ ...google, intent: { from: "invite", invite: TOKEN } })).toEqual({ ok: false, code: "invite" });

    m.accept.mockImplementationOnce(async () => {
      m.user = { id: "lan", organizationId: "org1", role: "member", emailVerified: NOW };
      return { ok: true };
    });
    expect(await googleSignIn({ ...google, intent: { from: "invite", invite: TOKEN } })).toEqual({ ok: true, userId: "lan", email: "mai@example.com" });
    expect(m.signUp).not.toHaveBeenCalled();
  });

  it("signs in to the login an invited address already has", async () => {
    m.accept.mockResolvedValueOnce({ ok: false, code: "taken" });
    m.user = { id: "u1", organizationId: "org1", role: "member", emailVerified: NOW };
    expect(await googleSignIn({ ...google, intent: { from: "invite", invite: TOKEN } })).toMatchObject({ ok: true, userId: "u1" });
  });
});

describe("readGoogleIntent", () => {
  it("reads the page's cookie, and takes anything odd as a plain sign-in", () => {
    const set = (v: unknown) => encodeURIComponent(JSON.stringify(v));
    expect(readGoogleIntent(set({ from: "signup", language: "vi" }))).toEqual({ from: "signup", invite: undefined, language: "vi" });
    expect(readGoogleIntent(set({ from: "invite", invite: TOKEN }))).toMatchObject({ from: "invite", invite: TOKEN });
    expect(readGoogleIntent(set({ from: "invite", invite: "../x" }))).toMatchObject({ from: "invite", invite: undefined });
    expect(readGoogleIntent(set({ from: "admin" }))).toMatchObject({ from: "login" });
    expect(readGoogleIntent("{not json")).toEqual({ from: "login" });
    expect(readGoogleIntent(undefined)).toEqual({ from: "login" });
  });

  it("sends a refusal back to the page it started from", () => {
    expect(googleFailUrl({ from: "invite", invite: TOKEN }, "inviteEmail")).toBe(`/invite/${TOKEN}?google=inviteEmail`);
    expect(googleFailUrl({ from: "signup" }, "unverified")).toBe("/signup?google=unverified");
    expect(googleFailUrl({ from: "login" }, "noAccount")).toBe("/login?google=noAccount");
  });
});
