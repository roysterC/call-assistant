"use client";

import { useEffect, useState } from "react";
import { useSession, signIn } from "next-auth/react";
import { signOutOfDevice } from "@/lib/push-client";
import { PageHeader } from "@/components/ui/page-header";
import { SettingsSection } from "@/components/settings/settings-section";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { CircleCheck, LogOut } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { useMe } from "@/components/providers/me-provider";
import { DeviceAlertsCard } from "@/components/notifications/device-alerts-card";
import { ClockPicker, LanguagePicker } from "@/components/i18n/language-picker";
import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";

const ROLE_LABEL: Record<string, MessageKey> = {
  superAdmin: "account.roleSuperAdmin",
  admin: "account.roleAdmin",
  member: "account.roleMember",
};

export default function AccountSettingsPage() {
  const { data: session } = useSession();
  const me = useMe();
  const { t } = useT();

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [saving, setSaving] = useState(false);
  // Set just now (a Google login's first): the form is "Change password" from here.
  const [madePassword, setMadePassword] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);

    if (newPassword.length < 8) {
      setMessage({ type: "error", text: t("account.passwordTooShort") });
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage({ type: "error", text: t("account.passwordMismatch") });
      return;
    }

    setSaving(true);
    try {
      const res = await apiFetch("/api/account/password", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setMessage({ type: "error", text: err.error || t("account.passwordFailed") });
        return;
      }
      // Changing the password signed out every session, this one included;
      // sign back in with the new password so the user carries on.
      const email = session?.user?.email;
      const again = email ? await signIn("credentials", { email, password: newPassword, redirect: false }) : null;
      if (!again || again.error) {
        window.location.href = "/login";
        return;
      }
      setMessage({ type: "success", text: t("account.passwordChanged") });
      setMadePassword(true);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch {
      // No connection: said, not swallowed.
      setMessage({ type: "error", text: t("account.passwordOffline") });
    } finally {
      setSaving(false);
    }
  }

  const fact = "text-xs font-semibold text-muted-foreground";
  // A login made with Google has no password to type first.
  const setting = me?.hasPassword === false && !madePassword;
  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-12">
      <PageHeader title={t("account.title")} />

      <SettingsSection id="profile" title={t("account.profile")}>
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className={fact}>{t("account.name")}</dt>
            <dd className="mt-1">{session?.user?.name || "—"}</dd>
          </div>
          <div className="min-w-0">
            <dt className={fact}>{t("account.email")}</dt>
            <dd className="mt-1 break-words">{session?.user?.email || "—"}</dd>
          </div>
          <div>
            <dt className={fact}>{t("account.role")}</dt>
            <dd className="mt-1">{t(ROLE_LABEL[me?.role ?? session?.user?.role ?? "member"] ?? "account.roleMember")}</dd>
          </div>
        </dl>
        <EmailConfirmation />
      </SettingsSection>

      <SettingsSection id="language" title={t("language.label")} description={t("language.hint")}>
        <LanguagePicker />
        <div className="mt-5 space-y-2 border-t border-border pt-4">
          <p className="font-medium">{t("clock.label")}</p>
          <ClockPicker />
          <p className="text-xs text-muted-foreground">{t("clock.hint")}</p>
        </div>
      </SettingsSection>

      <DeviceAlertsCard />

      <SettingsSection
        id="password"
        title={t(setting ? "account.setPassword" : "account.changePassword")}
        description={setting ? t("account.setPasswordHint") : undefined}
      >
        <form onSubmit={handleSubmit} className="max-w-sm space-y-4">
          {/* A hidden username, so a password manager knows whose this is. */}
          <input type="email" name="username" autoComplete="username" value={session?.user?.email ?? ""} readOnly hidden />
          {!setting && (
            <div className="space-y-1.5">
              <label htmlFor="current-password" className="text-sm font-medium">
                {t("account.currentPassword")}
              </label>
              <Input
                id="current-password"
                type="password"
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                required
                className="h-11 md:h-9"
              />
            </div>
          )}
          <div className="space-y-1.5">
            <label htmlFor="new-password" className="text-sm font-medium">
              {t("account.newPassword")}
            </label>
            <Input
              id="new-password"
              type="password"
              autoComplete="new-password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              required
              minLength={8}
              aria-describedby="new-password-hint"
              className="h-11 md:h-9"
            />
            <p id="new-password-hint" className="text-xs text-muted-foreground">
              {t("account.minLength")}
            </p>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="confirm-password" className="text-sm font-medium">
              {t("account.confirmPassword")}
            </label>
            <Input
              id="confirm-password"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              required
              minLength={8}
              className="h-11 md:h-9"
            />
          </div>

          {message && (
            <p
              role={message.type === "error" ? "alert" : "status"}
              className={cn("text-sm font-medium", message.type === "success" ? "text-tea-green-200" : "text-destructive")}
            >
              {message.text}
            </p>
          )}

          <Button type="submit" disabled={saving} className="phone:h-11">
            {saving ? t("account.saving") : t(setting ? "account.setPassword" : "account.changePassword")}
          </Button>
        </form>
      </SettingsSection>

      <SettingsSection id="sign-out" title={t("account.signOut")} description={t("account.signOutHint")}>
        <Button variant="outline" className="phone:h-11" onClick={() => void signOutOfDevice()}>
          <LogOut aria-hidden="true" />
          {t("account.signOut")}
        </Button>
      </SettingsSection>
    </div>
  );
}

/**
 * Whether this login's email is confirmed, and a button to confirm it: until
 * it is, "Forgot password?" is the only way back in, and that needs the
 * address to be theirs (src/lib/auth-tokens.ts).
 */
function EmailConfirmation() {
  const { t } = useT();
  const [verified, setVerified] = useState<boolean | null>(null);
  const [state, setState] = useState<"idle" | "sending" | "sent" | { error: string }>("idle");

  useEffect(() => {
    let live = true;
    apiFetch("/api/account/verify-email")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => live && d && setVerified(Boolean(d.verified)))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);

  async function send() {
    setState("sending");
    try {
      const res = await apiFetch("/api/account/verify-email", { method: "POST" });
      const d = await res.json().catch(() => ({}));
      setState(res.ok ? "sent" : { error: d.error || t("account.confirmationFailed") });
    } catch {
      setState({ error: t("account.confirmationFailed") });
    }
  }

  if (verified === null) return null;
  if (verified) {
    return (
      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="email-confirmed">
        <CircleCheck className="h-3.5 w-3.5 text-primary" aria-hidden />
        {t("account.emailConfirmed")}
      </p>
    );
  }
  return (
    <div className="mt-4 space-y-2 rounded-lg border border-border bg-muted/50 p-3" data-testid="email-unconfirmed">
      <p className="text-xs">{t("account.emailUnconfirmed")}</p>
      {state === "sent" ? (
        <p className="text-xs font-medium" role="status">{t("account.confirmationSent")}</p>
      ) : (
        <Button size="sm" variant="outline" className="phone:h-11" onClick={send} disabled={state === "sending"}>
          {t("account.sendConfirmation")}
        </Button>
      )}
      {typeof state === "object" && (
        <p className="text-xs text-destructive" role="alert">{state.error}</p>
      )}
    </div>
  );
}
