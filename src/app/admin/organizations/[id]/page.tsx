"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ArrowLeft, ExternalLink, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/ui/page-header";
import { SaveBar, useLeaveGuard } from "@/components/ui/unsaved-changes";
import { plural } from "@/lib/plural";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { InvitationsSection } from "@/components/admin/invitations";
import { OrgBilling } from "@/components/admin/billing";
import { FeaturesCard } from "@/components/admin/org/features-card";
import { PhoneNumbers } from "@/components/admin/org/phone-numbers";
import { Logins } from "@/components/admin/org/logins";
import { orgBody, settingsBody, snapshot, withEdits, type Org } from "@/components/admin/org/types";
import { Loading, Skeleton } from "@/components/ui/skeleton";

/** The onboarding steps (src/lib/onboarding.ts), as the admin reads them. */
const ONBOARDING_STEP_NAMES: Record<string, string> = {
  salon: "step 1, the salon's name and type",
  hours: "opening hours",
  services: "services",
  team: "the team",
  details: "how clients reach the salon",
  about: "about the salon",
  ready: "the last check, before Finish",
};

export default function OrganizationDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { confirm, notify } = useDialogs();
  const [org, setOrg] = useState<Org | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // As last loaded from the server: the page has unsaved changes while what
  // Save would send differs from it (the save bar and the leave guard).
  const [savedOrg, setSavedOrg] = useState<Org | null>(null);
  const orgRef = useRef<Org | null>(null);
  const savedRef = useRef<Org | null>(null);
  useEffect(() => {
    orgRef.current = org;
    savedRef.current = savedOrg;
  }, [org, savedOrg]);

  // Wrapped so the effect below can depend on it honestly. It was a plain
  // function, re-created every render, so listing it as a dependency would
  // have refetched on every render — which is why the dependency was
  // omitted and the lint rule suppressed rather than satisfied.
  //
  // Reloaded after adding a number or a login too: unsaved edits
  // to the form are kept through those (they used to vanish), and dropped
  // only after a save.
  const load = useCallback(async (opts: { keepEdits?: boolean } = {}) => {
    // The spinner is for the first load only. Reloading after a save used to
    // put it up too, which took the whole page away and brought it back at
    // the top; now the page updates where it stands.
    if (!orgRef.current) setLoading(true);
    try {
      const res = await fetch(`/api/admin/organizations/${params.id}`);
      if (!res.ok) throw new Error("Not found");
      const data: Org = await res.json();
      const current = orgRef.current;
      const edited =
        opts.keepEdits !== false && current && savedRef.current && snapshot(current) !== snapshot(savedRef.current);
      setSavedOrg(data);
      setOrg(edited && current ? withEdits(data, current) : data);
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  useEffect(() => {
    load();
  }, [load]);

  // Single Save button at the top of the page persists everything in one
  // shot: org-level fields (name/plan/anthropic key/enabled) PLUS all the
  // feature/prompt settings. Previously the page had two save buttons that
  // hit different endpoints, which was easy to miss and led to people
  // editing IG/FB prompts and walking away without saving them.
  /** Whether it saved: the page is only left after a save that worked. */
  async function save(): Promise<boolean> {
    if (!org) return false;
    setSaving(true);
    try {
      const orgPut = fetch(`/api/admin/organizations/${org.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(orgBody(org)),
      });

      const settingsPut = org.settings
        ? fetch(`/api/settings?asOrg=${org.id}`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(settingsBody(org.settings)),
          })
        : Promise.resolve(null);

      const [orgRes, settingsRes] = await Promise.all([orgPut, settingsPut]);
      if (!orgRes.ok || (settingsRes && !settingsRes.ok)) {
        const which = !orgRes.ok ? orgRes : settingsRes!;
        const err = await which.json().catch(() => ({}));
        notify(err.error || "Failed to save");
        return false;
      }
      await load({ keepEdits: false });
      // A save that worked used to say nothing, which left a new API key
      // looking as if it might not have taken.
      notify("Organisation saved", "success");
      return true;
    } catch {
      notify("Could not reach the server. Nothing was saved.");
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Note: feature/prompt saving was previously a separate `saveFeatures`
  // function with its own button. It's now folded into `save()` above so
  // a single click at the top of the page persists everything.

  function updateFeature<K extends keyof NonNullable<Org["settings"]>>(
    key: K,
    value: NonNullable<Org["settings"]>[K]
  ) {
    if (!org?.settings) return;
    setOrg({
      ...org,
      settings: { ...org.settings, [key]: value },
    });
  }

  async function deleteOrg() {
    if (!org) return;
    const yes = await confirm({
      title: `Delete "${org.name}" and all its data?`,
      body: "Every booking, client, call and login goes with it, and a card subscription is cancelled in Stripe. This cannot be undone.",
      confirmLabel: "Delete organisation",
      destructive: true,
    });
    if (!yes) return;
    const res = await fetch(`/api/admin/organizations/${org.id}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      notify(d.error || "Couldn't delete the organisation. Try again.");
      return;
    }
    router.push("/admin/organizations");
  }

  // Before the early returns below, so they run on every render.
  const dirty = Boolean(org && savedOrg && snapshot(org) !== snapshot(savedOrg));
  const discard = () => {
    if (org && savedOrg) setOrg(withEdits(org, savedOrg));
  };
  const { dialog: leaveDialog, leave } = useLeaveGuard({ dirty, save, discard });

  if (loading) {
    return (
      <Loading label="Loading" className="flex flex-col gap-5">
        <Skeleton className="h-8 w-64 rounded-xl" />
        <Skeleton className="h-40 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </Loading>
    );
  }

  if (!org) {
    return (
      <div className="text-center py-12">
        <p className="text-muted-foreground">Organisation not found</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <Button
          variant="ghost"
          size="sm"
          aria-label="Back to organisations"
          className="mt-0.5"
          onClick={() => leave("/admin/organizations")}
        >
          <ArrowLeft className="w-4 h-4" />
        </Button>
        <PageHeader
          className="flex-1"
          title={org.name}
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => leave(`/start?asOrg=${org.id}`)}
              >
                <ExternalLink className="w-4 h-4 mr-2" />
                View as org
              </Button>
              <Button variant="outline" onClick={deleteOrg}>
                <Trash2 className="w-4 h-4 mr-2" />
                Delete
              </Button>
            </>
          }
        />
      </div>

      {/*
        The slug, the volumes and — the point of putting it here — whether this
        org is enabled at all. That last one previously lived only in a toggle
        further down the page, so a disabled client looked exactly like a live
        one until you scrolled.
      */}
      <p className="text-sm text-muted-foreground -mt-3 ml-12 flex items-center gap-3 flex-wrap">
        <code className="bg-muted px-1.5 py-0.5 rounded text-xs">
          {org.slug}
        </code>
        <span>{plural(org._count.leads, "lead")}</span>
        <span>{plural(org._count.calls, "call")}</span>
        <span className={org.enabled ? "text-tea-green-200" : "text-red-600"}>
          {org.enabled ? "Enabled" : "Disabled"}
        </span>
      </p>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Organisation</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <label className="text-sm font-medium">Name</label>
            <Input
              value={org.name}
              onChange={(e) => setOrg({ ...org, name: e.target.value })}
              className="mt-1"
            />
          </div>
          <div>
            <label className="text-sm font-medium">
              Anthropic API key override
            </label>
            <Input
              value={org.anthropicApiKeyOverride || ""}
              onChange={(e) =>
                setOrg({
                  ...org,
                  anthropicApiKeyOverride: e.target.value || null,
                })
              }
              placeholder="Leave blank to use shared Kikai key"
              className="mt-1"
              type="password"
            />
          </div>
          <div>
            <label htmlFor="usage-markup" className="text-sm font-medium">
              Markup on AI call costs
            </label>
            <div className="mt-1 flex items-center gap-2">
              <Input
                id="usage-markup"
                inputMode="numeric"
                value={org.usageMarkupPercent ?? ""}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9]/g, "");
                  setOrg({ ...org, usageMarkupPercent: v === "" ? null : Number(v) });
                }}
                placeholder="Not set"
                className="w-28"
              />
              <span className="text-sm text-muted-foreground">%</span>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              What the salon is charged on top of what its calls cost us: 100% shows them double our cost.
              Blank hides charges from the salon altogether. Only super-admins ever see the cost itself.
            </p>
          </div>
          <div className="flex items-center justify-between">
            <label className="text-sm font-medium">Enabled</label>
            <Button
              variant={org.enabled ? "default" : "outline"}
              size="sm"
              onClick={() => setOrg({ ...org, enabled: !org.enabled })}
            >
              {org.enabled ? "Enabled" : "Disabled"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <OrgBilling orgId={org.id} />

      {/* Features & Prompts (super-admin only) */}
      <FeaturesCard org={org} updateFeature={updateFeature} />

      <PhoneNumbers org={org} onChanged={load} />

      <Logins org={org} onChanged={load} />

      {org.needsOnboarding && (
        <p className="rounded-xl border border-light-bronze-300 bg-light-bronze-900/40 px-4 py-3 text-sm" data-testid="onboarding-pending">
          {org.onboardingStep ? (
            <>
              The owner is setting up: they&apos;ve reached <strong>{ONBOARDING_STEP_NAMES[org.onboardingStep] ?? org.onboardingStep}</strong>.
              You&apos;ll be emailed when they finish (NOTIFY_EMAIL).
            </>
          ) : (
            <>
              The owner hasn&apos;t started setting up yet. When they sign in, they&apos;re taken through the salon&apos;s
              name, type, opening hours, services and team.
            </>
          )}
        </p>
      )}

      <InvitationsSection orgId={org.id} onChange={() => load({ keepEdits: true })} />

      {/* Comes up once something is changed; see unsaved-changes.tsx. */}
      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} onDiscard={discard} />
      {leaveDialog}
    </div>
  );
}
