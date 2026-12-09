"use client";

/**
 * Setting the salon up, the first time its owner signs in (src/lib/onboarding.ts
 * has the steps and their rules). One thing at a time, each saved on Next, so
 * someone who closes the tab comes back to where they were; the price list
 * and team, the long steps, are kept in the browser as they are typed, so a
 * reload halfway through a price list loses nothing either. Uses the same
 * editors as Settings, and saves through the same API, so nothing here can
 * set the salon up differently from Settings. In English or Vietnamese, with
 * the flags in the header to switch.
 *
 * Finishing shows what to do next: the salon's booking page (put live from
 * there), the diary, Kikai on their phone, their team's logins, and (if it
 * is not on yet) where to ask for the receptionist.
 *
 * A problem is said where it is (under the phone number, or at the top of
 * the step), and focus goes to it; a new step's heading takes focus, so a
 * screen reader hears where it is.
 *
 * Staff who sign in first are told the salon is still being set up.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { signOut } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, Camera, Check, Copy, ExternalLink, Globe, Loader2, Pencil, PhoneCall, Smartphone, UserPlus, Users } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BrandMark } from "@/components/dashboard/sidebar";
import { OpeningHoursEditor } from "@/components/settings/opening-hours-editor";
import { PriceListEditor } from "@/components/settings/price-list-editor";
import { addServicesToMenu, flattenMenu, type SalonMenu } from "@/lib/price-menu";
import { ServicesImport } from "@/components/settings/services-import";
import { StylistsEditor } from "@/components/settings/stylists-editor";
import { LanguageFlags } from "@/components/i18n/language-flags";
import { useLanguage, useT } from "@/components/providers/language-provider";
import { toMinutes, type DayHours } from "@/lib/business-hours";
import type { SalonService, Stylist } from "@/lib/salon-config";
import { SALON_FAQ_MAX } from "@/lib/salon-knowledge";
import { minutesTime, type MessageKey } from "@/lib/i18n";
import {
  resumeAt,
  stepProblem,
  stepsFor,
  wrongWayDay,
  type OnboardingStep,
} from "@/lib/onboarding";
import { Loading, Skeleton } from "@/components/ui/skeleton";

interface Draft {
  businessName: string;
  contactPhone: string;
  businessHours: DayHours[];
  services: SalonService[];
  /** The price list as treatments (price-menu.ts); `services` is made from it. */
  menu: SalonMenu;
  teamMembers: Stylist[];
  salonFaq: string;
}

/** What stops a step, and where it is said: under the field it is about, or at the top of the step. */
interface Problem {
  text: string;
  at: "step" | "contact" | "name";
  /** The step's own check (not the server's): it goes once the step passes. */
  check?: boolean;
}

/** The salon's public pages, from /api/settings, for the last screen's link. */
interface Site {
  slug: string | null;
  bookingOrigin: string | null;
  salonSite: string | null;
  live: boolean;
}

/** The long steps' work, kept in this browser until the step is saved. */
const draftKey = (userId: string | null) => `kikai:onboarding:${userId ?? "owner"}`;
type Kept = Partial<Pick<Draft, "menu" | "teamMembers">>;
function readKept(userId: string | null): Kept {
  try {
    return JSON.parse(localStorage.getItem(draftKey(userId)) ?? "{}") as Kept;
  } catch {
    return {};
  }
}
function writeKept(userId: string | null, kept: Kept) {
  try {
    if (Object.keys(kept).length) localStorage.setItem(draftKey(userId), JSON.stringify(kept));
    else localStorage.removeItem(draftKey(userId));
  } catch {
    // Private window or storage off: the step is still saved on Next.
  }
}

/** A week to start from, rather than seven closed days: Monday to Saturday, nine till half five. */
const STARTER_WEEK: DayHours[] = [0, 1, 2, 3, 4, 5, 6].map((day) =>
  day === 0 ? { day, closed: true, open: "", close: "" } : { day, closed: false, open: "09:00", close: "17:30" }
);

export default function OnboardingPage() {
  const router = useRouter();
  const { t } = useT();
  const { clock } = useLanguage();
  const [loaded, setLoaded] = useState<"loading" | "owner" | "staff" | "failed">("loading");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [answersCustomers, setAnswersCustomers] = useState(false);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [step, setStep] = useState<OnboardingStep>("hours");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Came from the last look's "Change": Next saves and goes back there.
  const [returning, setReturning] = useState(false);
  const [savedName, setSavedName] = useState("");
  const [site, setSite] = useState<Site>({ slug: null, bookingOrigin: null, salonSite: null, live: false });
  const heading = useRef<HTMLHeadingElement>(null);
  // The team as saved: "Add me" after taking yourself out puts back that
  // same record (with its id), not a new one the server cannot match.
  const savedTeam = useRef<Stylist[]>([]);
  const stepError = useRef<HTMLParagraphElement>(null);
  // Not on the first load: the page's own first focus is fine there.
  const moved = useRef(false);

  const steps = useMemo(() => stepsFor(answersCustomers), [answersCustomers]);
  const at = steps.indexOf(step);

  useEffect(() => {
    let live = true;
    Promise.all([apiFetch("/api/onboarding").then((r) => r.json()), apiFetch("/api/settings").then((r) => r.json())])
      .then(([o, s]) => {
        if (!live) return;
        if (!o.needsOnboarding) {
          router.replace("/start");
          return;
        }
        if (!o.isOwner) {
          setLoaded("staff");
          return;
        }
        const st = s.settings ?? {};
        // Typed on the long steps before a reload, and not saved yet.
        const kept = readKept(o.ownerUserId ?? null);
        const menu: SalonMenu = kept.menu ?? st.menu ?? { treatments: [], extras: [] };
        const d: Draft = {
          businessName: st.businessName || o.name || "",
          contactPhone: st.contactPhone ?? "",
          businessHours: st.businessHours?.length ? st.businessHours : STARTER_WEEK,
          services: kept.menu ? flattenMenu(menu) : (st.services ?? []),
          menu,
          teamMembers: kept.teamMembers ?? st.teamMembers ?? [],
          salonFaq: st.salonFaq ?? "",
        };
        setSavedName(d.businessName);
        savedTeam.current = st.teamMembers ?? [];
        setSite({
          slug: s.organizationSlug ?? null,
          bookingOrigin: s.bookingOrigin ?? null,
          salonSite: s.salonSite ?? null,
          live: Boolean(st.onlineBookingEnabled),
        });
        const answers = Boolean(
          st.voiceEnabled || st.chatbotEnabled || st.whatsappEnabled || st.instagramEnabled || st.facebookEnabled
        );
        setDraft(d);
        setAnswersCustomers(answers);
        setOwnerName(o.ownerName);
        setOwnerUserId(o.ownerUserId ?? null);
        setVoiceEnabled(Boolean(o.voiceEnabled));
        // Back where they left off: the furthest step they reached, but never
        // past one still to do. A first visit starts at the hours (the name
        // was asked at sign-up, and is changed on the last look).
        const own = stepsFor(answers);
        const reached = own.includes(o.step) ? (o.step as OnboardingStep) : null;
        const firstGap = resumeAt(own, { ...d, businessHours: st.businessHours ?? [] });
        setStep(
          !reached ? own[0] : own.indexOf(firstGap) < own.indexOf(reached) ? firstGap : reached
        );
        setLoaded("owner");
      })
      .catch(() => live && setLoaded("failed"));
    return () => {
      live = false;
    };
  }, [router]);

  function go(next: OnboardingStep, opts?: { returning?: boolean }) {
    setProblem(null);
    setReturning(Boolean(opts?.returning));
    moved.current = true;
    setStep(next);
    document.getElementById("onboarding-top")?.scrollIntoView({ block: "start" });
  }

  // A new step: its heading takes focus, so the next Tab starts there and a
  // screen reader says which step it is.
  useEffect(() => {
    if (moved.current) heading.current?.focus({ preventScroll: true });
  }, [step]);

  /** Say what is wrong, where it is, and go there. */
  const show = useCallback((p: Problem) => {
    setProblem(p);
    requestAnimationFrame(() => {
      const target = p.at === "contact" ? document.getElementById("contact") : p.at === "name" ? document.getElementById("salon-name") : stepError.current;
      target?.focus();
      target?.scrollIntoView({ block: "center" });
    });
  }, []);

  /** The server's no, in the reader's language where it can be. */
  async function put(url: string, body: unknown): Promise<Record<string, unknown> | null> {
    const res = await apiFetch(url, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.code === "contactPhone") show({ text: t("onb.err.phone"), at: "contact" });
      else if (data.code === "hoursOrder" && typeof data.day === "number")
        show({ text: t("onb.err.hoursOrder", { day: t(`day.${data.day}` as MessageKey) }), at: "step" });
      // The team changed under this page (another tab, or Settings): only a reload sorts it.
      else if (res.status === 409) show({ text: t("onb.err.reload"), at: "step" });
      else show({ text: t("onb.err.save"), at: "step" });
      return null;
    }
    return data;
  }

  /** Save this step; whether it worked. */
  async function save(d: Draft): Promise<boolean> {
    switch (step) {
      case "salon":
        return Boolean(await put("/api/onboarding", { name: d.businessName }));
      case "hours":
        // Sent empty too, so a number taken out is taken out.
        return Boolean(await put("/api/settings", { businessHours: d.businessHours, contactPhone: d.contactPhone }));
      case "services": {
        const ok = Boolean(await put("/api/settings", { menu: d.menu }));
        if (ok) forget("menu");
        return ok;
      }
      case "team": {
        const sent = d.teamMembers.filter((m) => m.name.trim());
        const ok = Boolean(await put("/api/settings", { teamMembers: sent }));
        if (ok) forget("teamMembers");
        if (ok) savedTeam.current = sent;
        return ok;
      }
      case "about":
        return Boolean(await put("/api/settings", { salonFaq: d.salonFaq }));
      case "ready":
        return true;
    }
  }

  /** The long steps' unsaved work, out of the browser once saved. */
  function forget(part: keyof Kept) {
    const kept = readKept(ownerUserId);
    delete kept[part];
    writeKept(ownerUserId, kept);
  }

  // A check's message goes once what it asked for is done (the hours put
  // right, someone added), rather than staying to contradict the page.
  useEffect(() => {
    if (problem?.check && draft && stepProblem(step, draft) === null) setProblem(null);
  }, [problem, draft, step]);

  // The price list and team as typed, kept until their step is saved.
  useEffect(() => {
    if (!draft || (step !== "services" && step !== "team")) return;
    const kept = readKept(ownerUserId);
    writeKept(ownerUserId, step === "services" ? { ...kept, menu: draft.menu } : { ...kept, teamMembers: draft.teamMembers });
  }, [draft, step, ownerUserId]);

  async function next() {
    if (!draft || busy) return;
    const wrong = stepProblem(step, draft);
    if (wrong) {
      const day = wrong === "hoursOrder" ? wrongWayDay(draft.businessHours) : null;
      show({
        text: day !== null ? t("onb.err.hoursOrder", { day: t(`day.${day}` as MessageKey) }) : t(`onb.err.${wrong}` as MessageKey),
        at: wrong === "name" ? "name" : "step",
        check: true,
      });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      if (step === "ready") {
        // The name is changed on the last look: kept before finishing.
        if (draft.businessName.trim() !== savedName.trim()) {
          if (!(await put("/api/onboarding", { name: draft.businessName }))) return;
          setSavedName(draft.businessName);
        }
        const res = await apiFetch("/api/onboarding", { method: "POST" });
        if (!res.ok) {
          show({ text: t("onb.err.notReady"), at: "step" });
          return;
        }
        writeKept(ownerUserId, {});
        setDone(true);
        document.getElementById("onboarding-top")?.scrollIntoView({ block: "start" });
        return;
      }
      if (await save(draft)) {
        // From the last look's "Change": back there, not through the rest again.
        if (returning) {
          go("ready");
          return;
        }
        const following = steps[at + 1];
        // Where they have got to, for Kikai and for coming back: best effort.
        void apiFetch("/api/onboarding", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reached: following }),
        }).catch(() => {});
        go(following);
      }
    } catch {
      show({ text: t("common.offline"), at: "step" });
    } finally {
      setBusy(false);
    }
  }

  if (loaded === "loading" || (loaded === "owner" && !draft)) {
    return (
      <Shell>
        <Loading label={t("common.loading")} className="flex flex-col gap-4">
          <Skeleton className="h-6 w-56 rounded-lg" />
          <Skeleton className="h-4 w-80 max-w-full rounded-md" />
          <Skeleton className="h-40 rounded-2xl" />
        </Loading>
      </Shell>
    );
  }

  if (loaded === "failed" || loaded === "staff") {
    return (
      <Shell>
        <div className="mx-auto max-w-md space-y-3 px-4 py-16 text-center">
          <h1 className="font-heading text-2xl font-semibold">
            {loaded === "staff" ? t("onb.staffTitle") : t("inv.broken")}
          </h1>
          <p className="text-sm text-muted-foreground">{loaded === "staff" ? t("onb.staffBody") : t("onb.loadFailed")}</p>
        </div>
      </Shell>
    );
  }

  const d = draft!;
  const set = (patch: Partial<Draft>) => {
    // What was said is answered by changing it (a problem at the top stays
    // until Next is tried again, so it does not vanish while it is read).
    setProblem((p) => (p && p.at !== "step" ? null : p));
    // On the latest draft, not this render's: an Undo pressed later in an
    // editor puts back its one item without reverting what changed since.
    setDraft((cur) => (cur ? { ...cur, ...patch } : cur));
  };

  if (done) return <Finished salon={d.businessName} voiceEnabled={voiceEnabled} site={site} teamSize={d.teamMembers.length} />;

  const openDays = d.businessHours.filter((h) => !h.closed).sort((a, b) => ((a.day + 6) % 7) - ((b.day + 6) % 7));
  const named = d.services.filter((s) => s.name.trim());
  const time = (hhmm: string) => minutesTime(toMinutes(hhmm), clock);
  const weekSummary = () => {
    const runs: { from: DayHours; to: DayHours }[] = [];
    for (const h of openDays) {
      const last = runs[runs.length - 1];
      if (last && (last.to.day + 1) % 7 === h.day && last.to.open === h.open && last.to.close === h.close) last.to = h;
      else runs.push({ from: h, to: h });
    }
    const short = (x: DayHours) => t(`dayShort.${x.day}` as MessageKey);
    return runs
      .map(({ from, to }) => `${short(from)}${from === to ? "" : `–${short(to)}`} ${time(from.open)}–${time(from.close)}`)
      .join(", ");
  };
  const meInTeam = ownerName
    ? d.teamMembers.some((m) => m.name.trim().toLowerCase() === ownerName.trim().toLowerCase())
    : true;

  // Enter in a box goes on, as it does in a form (not in a text area, and
  // not in a drawer, which has its own Done).
  const enterGoesOn = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (e.key !== "Enter" || e.shiftKey || el.tagName !== "INPUT" || (el as HTMLInputElement).type === "checkbox") return;
    // Not on the last look: Enter in the name there would finish setting up.
    if (step === "ready") return;
    if (el.closest("[role=dialog]")) return;
    e.preventDefault();
    void next();
  };

  const tall = "phone:h-11";

  return (
    <Shell>
      <div id="onboarding-top" className="mx-auto w-full max-w-2xl px-4 pb-36 pt-6 md:pt-10" onKeyDown={enterGoesOn}>
        <ol className="mb-6 flex gap-1.5" aria-label={t("onb.step", { n: at + 1, total: steps.length })}>
          {steps.map((s, i) => (
            <li
              key={s}
              className={cn("h-1.5 flex-1 rounded-full", i <= at ? "bg-primary" : "bg-muted")}
              aria-current={s === step ? "step" : undefined}
            />
          ))}
        </ol>
        <p className="text-xs font-medium text-muted-foreground">{t("onb.step", { n: at + 1, total: steps.length })}</p>
        <h1 ref={heading} tabIndex={-1} className="mt-1 font-heading text-2xl font-semibold outline-none">
          {t(`onb.${step}.title` as MessageKey)}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{t(`onb.${step}.hint` as MessageKey)}</p>

        {/* What stops this step, at its top, and focused when said. */}
        {problem?.at === "step" && (
          <p
            ref={stepError}
            id="step-error"
            role="alert"
            tabIndex={-1}
            className="mt-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-800 outline-none"
          >
            {problem.text}
          </p>
        )}

        <div className="mt-6 space-y-5">
          {step === "salon" && (
            <div>
              <label htmlFor="salon-name" className="text-sm font-medium">{t("onb.salonName")}</label>
              <Input
                id="salon-name"
                value={d.businessName}
                onChange={(e) => set({ businessName: e.target.value })}
                autoComplete="organization"
                className={cn("mt-1", tall)}
                autoFocus
              />
            </div>
          )}

          {step === "hours" && (
            <>
              <p className="rounded-xl border border-tea-green-600 bg-tea-green-900 px-4 py-3 text-sm" data-testid="hours-prompt">
                {t("onb.hoursPrompt")}
              </p>
              <OpeningHoursEditor value={d.businessHours} onChange={(businessHours) => set({ businessHours })} />
              <div>
                <label htmlFor="contact" className="text-sm font-medium">{t("onb.phoneOptional")}</label>
                <Input
                  id="contact"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  value={d.contactPhone}
                  onChange={(e) => set({ contactPhone: e.target.value })}
                  aria-invalid={problem?.at === "contact" || undefined}
                  aria-describedby={problem?.at === "contact" ? "contact-error contact-hint" : "contact-hint"}
                  className={cn("mt-1", tall)}
                />
                {problem?.at === "contact" && (
                  <p id="contact-error" className="mt-1.5 text-[13px] font-medium text-destructive">
                    {problem.text}
                  </p>
                )}
                <p id="contact-hint" className="mt-1 text-xs text-muted-foreground">{t("onb.phoneHint")}</p>
              </div>
            </>
          )}

          {step === "services" && (
            <>
              {/* The quickest way through, and so the first thing: a photo of the price list. */}
              <div className="rounded-2xl border bg-card p-4 sm:p-5" data-testid="price-list-photo">
                <div className="flex items-start gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-tea-green-900 text-tea-green-200">
                    <Camera className="h-5 w-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1 space-y-3">
                    <div>
                      <h2 className="font-medium">{t("onb.photoTitle")}</h2>
                      <p className="text-sm text-muted-foreground">{t("onb.photoIntro")}</p>
                    </div>
                    <ServicesImport
                      primary
                      label={t("onb.photoAction")}
                      services={d.services}
                      onApply={(services) => {
                        const menu = addServicesToMenu(d.menu, services);
                        set({ menu, services: flattenMenu(menu) });
                      }}
                    />
                  </div>
                </div>
              </div>
              <section aria-labelledby="price-list-heading" className="space-y-3">
                <h2 id="price-list-heading" className="sr-only">{t("onb.priceList")}</h2>
                <p className="text-sm font-medium">{t("onb.orOwnSimple")}</p>
                <PriceListEditor
                  simple
                  keptNote={t("onb.keptOnNext")}
                  value={d.menu}
                  onChange={(menu) => set({ menu, services: flattenMenu(menu) })}
                  // Undo on the latest draft (it is saved again with the step's Next).
                  update={(change) =>
                    setDraft((cur) => {
                      if (!cur) return cur;
                      const menu = change(cur.menu);
                      return { ...cur, menu, services: flattenMenu(menu) };
                    })
                  }
                />
                {named.length > 0 && <p className="text-xs text-muted-foreground">{t("onb.checkTimesShort")}</p>}
              </section>
            </>
          )}

          {step === "team" && (
            <>
              {!meInTeam && ownerName && (
                <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-4" data-testid="add-me">
                  <Users className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
                  <p className="min-w-0 flex-1 text-sm font-medium">{t("onb.addMeQ")}</p>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className={tall}
                    onClick={() => {
                      const before = savedTeam.current.find(
                        (m) => (ownerUserId && m.userId === ownerUserId) || m.name.trim().toLowerCase() === ownerName.trim().toLowerCase()
                      );
                      set({
                        teamMembers: [
                          before ?? { name: ownerName, role: "", workingDays: [], services: [], ...(ownerUserId ? { userId: ownerUserId } : {}) },
                          ...d.teamMembers,
                        ],
                      });
                      // The button goes once they are in: focus on to the next thing to do.
                      requestAnimationFrame(() => document.getElementById("onboarding-next")?.focus());
                    }}
                  >
                    <UserPlus className="mr-1.5 h-4 w-4" aria-hidden />
                    {t("onb.addMe", { name: ownerName })}
                  </Button>
                </div>
              )}
              <StylistsEditor
                value={d.teamMembers}
                services={d.services}
                businessHours={d.businessHours}
                keptNote={t("onb.keptOnNext")}
                onChange={(teamMembers) => set({ teamMembers })}
              />
            </>
          )}

          {step === "about" && (
            <div className="space-y-2">
              <Textarea
                aria-label={t("onb.aboutLabel")}
                value={d.salonFaq}
                maxLength={SALON_FAQ_MAX}
                rows={8}
                placeholder={t("onb.aboutPlaceholder")}
                onChange={(e) => set({ salonFaq: e.target.value })}
                className="min-h-40"
              />
              <p className="text-xs text-muted-foreground">{t("onb.aboutHint")}</p>
            </div>
          )}

          {step === "ready" && (
            <>
              {/* The name, asked at sign-up, is changed here rather than in a step of its own. */}
              <div>
                <label htmlFor="salon-name" className="text-sm font-medium">{t("onb.salonName")}</label>
                <Input
                  id="salon-name"
                  value={d.businessName}
                  onChange={(e) => set({ businessName: e.target.value })}
                  autoComplete="organization"
                  maxLength={100}
                  aria-invalid={problem?.at === "name" || undefined}
                  aria-describedby={problem?.at === "name" ? "name-error" : undefined}
                  className={cn("mt-1", tall)}
                />
                {problem?.at === "name" && (
                  <p id="name-error" className="mt-1.5 text-[13px] font-medium text-destructive">
                    {problem.text}
                  </p>
                )}
              </div>
              <ul className="divide-y divide-border rounded-xl border bg-card">
                {(
                  [
                    [
                      "hours",
                      openDays.length === 0
                        ? t("onb.closedAll")
                        : openDays.length === 1
                          ? t("onb.openDay1")
                          : t("onb.openDays", { n: openDays.length }),
                      [weekSummary(), d.contactPhone.trim() || t("onb.contactNone")].join(" · "),
                    ],
                    [
                      "services",
                      named.length === 1 ? t("onb.servicesCount1") : t("onb.servicesCount", { n: named.length }),
                      [named.map((s) => s.name).slice(0, 4).join(", "), named.length > 4 ? t("onb.more", { n: named.length - 4 }) : ""]
                        .filter(Boolean)
                        .join(" "),
                    ],
                    [
                      "team",
                      d.teamMembers.length === 1 ? t("onb.teamCount1") : t("onb.teamCount", { n: d.teamMembers.length }),
                      d.teamMembers.map((m) => m.name).join(", "),
                    ],
                    ...(answersCustomers
                      ? [
                          [
                            "about",
                            t("onb.about.title"),
                            d.salonFaq.trim()
                              ? t("onb.lines", { n: d.salonFaq.split("\n").filter((l) => l.trim()).length })
                              : t("onb.nothingYet"),
                          ],
                        ]
                      : []),
                  ] as [OnboardingStep, string, string][]
                ).map(([s, head, detail]) => (
                  <li key={s} className="flex items-center gap-3 px-4 py-3">
                    <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{head}</p>
                      {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      className={tall}
                      onClick={() => go(s, { returning: true })}
                      aria-label={`${t("onb.change")}: ${t(`onb.${s}.title` as MessageKey)}`}
                    >
                      <Pencil className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                      {t("onb.change")}
                    </Button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </div>

      {/* Always in reach, however long the step: on a phone, under a thumb. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {/* Changing one thing from the last look: Next takes it back there. */}
          {at > 0 && !returning ? (
            <Button variant="outline" className={tall} onClick={() => go(steps[at - 1])} disabled={busy}>
              <ArrowLeft className="mr-1.5 h-4 w-4" aria-hidden />
              {t("common.back")}
            </Button>
          ) : null}
          <span className="flex-1" />
          {step === "about" && !d.salonFaq.trim() && !returning ? (
            <Button variant="ghost" className={tall} onClick={() => go(steps[at + 1])} disabled={busy}>
              {t("onb.skip")}
            </Button>
          ) : null}
          <Button id="onboarding-next" className={tall} onClick={next} aria-disabled={busy || undefined}>
            {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
            {step === "ready" ? t("onb.finish") : returning ? t("onb.saveBack") : t("onb.next")}
            {step !== "ready" && !busy && <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />}
          </Button>
        </div>
      </div>
    </Shell>
  );
}

/** The salon's public page: on its own address, the booking address, or /s/<slug> here. */
function siteUrl(site: Site): string | null {
  if (!site.slug) return null;
  if (site.salonSite) return site.salonSite;
  if (site.bookingOrigin) return `${site.bookingOrigin}/${site.slug}`;
  return typeof window === "undefined" ? null : `${window.location.origin}/s/${site.slug}`;
}

/** After Finish: what to do next, so the end of setting up is a beginning. */
function Finished({ salon, voiceEnabled, site, teamSize }: { salon: string; voiceEnabled: boolean; site: Site; teamSize: number }) {
  const { t } = useT();
  const [live, setLive] = useState(site.live);
  const [turning, setTurning] = useState(false);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const url = siteUrl(site);
  // Which address to open on a phone: said on a computer, not to someone already on one.
  const address =
    typeof window === "undefined" || window.matchMedia("(pointer: coarse)").matches ? "" : window.location.host;

  // The end of setting up is a new page: its heading takes focus.
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);

  async function putLive() {
    setTurning(true);
    setFailed(false);
    try {
      const res = await apiFetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onlineBookingEnabled: true }),
      });
      if (res.ok) {
        setLive(true);
        // The button is gone: focus on to Copy, the next thing to do.
        requestAnimationFrame(() => document.getElementById("copy-booking-link")?.focus());
      } else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setTurning(false);
    }
  }

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard: the address is on screen to select by hand.
    }
  }

  const tall = "phone:h-11";
  const items: { icon: typeof CalendarDays; title: string; body: React.ReactNode; action?: React.ReactNode }[] = [
    ...(url
      ? [
          {
            icon: Globe,
            title: t("done.booking"),
            body: (
              <>
                <span role="status" className="block">{live ? t("done.bookingLive") : t("done.bookingOff")}</span>
                {live && <span className="mt-1.5 block break-all font-medium text-foreground">{url}</span>}
                {failed && (
                  <span role="alert" className="mt-1.5 block text-[13px] font-medium text-destructive">
                    {t("done.bookingFailed")}
                  </span>
                )}
              </>
            ),
            action: live ? (
              <div className="flex gap-2">
                <Button id="copy-booking-link" type="button" variant="outline" className={tall} onClick={copy}>
                  {copied ? <Check className="mr-1.5 h-4 w-4" aria-hidden /> : <Copy className="mr-1.5 h-4 w-4" aria-hidden />}
                  {copied ? t("online.copied") : t("online.copy")}
                </Button>
                <a href={url} target="_blank" rel="noreferrer" className={buttonVariants({ className: tall })}>
                  {t("online.open")}
                  <ExternalLink className="ml-1.5 h-4 w-4" aria-hidden />
                </a>
              </div>
            ) : (
              <Button type="button" className={tall} onClick={putLive} aria-disabled={turning || undefined}>
                {turning && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" aria-hidden />}
                {t("done.bookingOn")}
              </Button>
            ),
          },
        ]
      : []),
    {
      icon: CalendarDays,
      title: t("done.diary"),
      body: t("done.diaryHint"),
      action: (
        <Link href="/calendar" className={buttonVariants({ variant: url ? "outline" : "default", className: tall })}>
          {t("done.diary")}
          <ArrowRight className="ml-1.5 h-4 w-4" aria-hidden />
        </Link>
      ),
    },
    {
      icon: Smartphone,
      title: t("done.phone"),
      body: (
        <>
          {address && <span className="block">{t("done.phoneAt", { address })}</span>}
          <span className="block">{t("done.phoneIos")}</span>
          <span className="block">{t("done.phoneAndroid")}</span>
        </>
      ),
    },
    // Logins for the team: only when there is a team besides the owner.
    ...(teamSize > 1
      ? [
          {
            icon: Users,
            title: t("done.team"),
            body: t("done.teamHint"),
            action: (
              <Link href="/settings#team-logins" className={buttonVariants({ variant: "outline", className: tall })}>
                {t("done.team")}
              </Link>
            ),
          },
        ]
      : []),
    ...(voiceEnabled
      ? []
      : [
          {
            icon: PhoneCall,
            title: t("done.line"),
            body: t("done.lineHint"),
            action: (
              <Link href="/settings#ai-tools" className={buttonVariants({ variant: "outline", className: tall })}>
                {t("done.lineLink")}
              </Link>
            ),
          },
        ]),
  ];
  return (
    <Shell>
      <div id="onboarding-top" className="mx-auto w-full max-w-2xl px-4 pb-16 pt-6 md:pt-10" data-testid="onboarding-done">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-tea-green-900 text-tea-green-200">
          <Check className="h-6 w-6" aria-hidden />
        </span>
        <h1 ref={heading} tabIndex={-1} className="mt-4 font-heading text-2xl font-semibold outline-none">
          {t("done.title")}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">{t("done.intro", { salon })}</p>
        <ul className="mt-6 space-y-3">
          {items.map(({ icon: Icon, title, body, action }) => (
            <li key={title} className="flex flex-wrap items-start gap-3 rounded-2xl border bg-card p-4">
              <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1 basis-56">
                <h2 className="font-medium">{title}</h2>
                <p className="text-sm text-muted-foreground">{body}</p>
              </div>
              {action}
            </li>
          ))}
        </ul>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  const { t } = useT();
  return (
    // scroll-pb: a field tabbed to is never left under the fixed bar at the bottom.
    <div className="h-dvh scroll-pb-28 overflow-y-auto bg-background">
      <header className="border-b">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center gap-3 px-4">
          <BrandMark size="sm" alt="" />
          <span className="flex-1 font-heading font-semibold">Kikai</span>
          <LanguageFlags />
          <Button variant="ghost" size="sm" className="phone:h-11" onClick={() => signOut({ callbackUrl: "/login" })}>
            {t("onb.signOut")}
          </Button>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}
