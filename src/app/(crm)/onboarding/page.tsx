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
import { signOut, useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, Camera, Check, Copy, ExternalLink, Globe, Keyboard, ListChecks, Loader2, LogOut, MoreHorizontal, Pencil, PhoneCall, Smartphone, UserPlus, UserRound, Users } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { BrandMark } from "@/components/dashboard/sidebar";
import { WeekHours } from "@/components/onboarding/week-hours";
import { QuickServices } from "@/components/onboarding/quick-services";
import { StarterPicker } from "@/components/onboarding/starter-picker";
import { startersAsServices } from "@/lib/starter-services";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { addServicesToMenu, flattenMenu, plainClashes, type SalonMenu } from "@/lib/price-menu";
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
  usualHours,
  type OnboardingStep,
} from "@/lib/onboarding";
import { Loading, Skeleton } from "@/components/ui/skeleton";
import { useDialogs } from "@/components/providers/dialogs-provider";

interface Draft {
  businessName: string;
  contactPhone: string;
  businessHours: DayHours[];
  services: SalonService[];
  /** The price list as treatments (price-menu.ts); `services` is made from it. */
  menu: SalonMenu;
  teamMembers: Stylist[];
  salonFaq: string;
  /** The owner's name, asked with the salon's when either is missing. */
  ownerName: string;
}

/** What stops a step, and where it is said: under the field it is about, or at the top of the step. */
interface Problem {
  text: string;
  at: "step" | "contact" | "name" | "ownerName";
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
type Kept = Partial<Pick<Draft, "menu" | "teamMembers" | "businessHours" | "contactPhone">>;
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
  const { clock, lang } = useLanguage();
  const { confirm } = useDialogs();
  const { update: refreshSession } = useSession();
  const [loaded, setLoaded] = useState<"loading" | "owner" | "staff" | "failed">("loading");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [answersCustomers, setAnswersCustomers] = useState(false);
  // A name to ask for (the salon's, the owner's): the first step asks both.
  // Decided once, so naming the salon does not renumber the steps.
  const [askNames, setAskNames] = useState(false);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [ownerUserId, setOwnerUserId] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [step, setStep] = useState<OnboardingStep>("hours");
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  // Came from the last look's "Change": Next saves and goes back there.
  const [returning, setReturning] = useState(false);
  // Services: "Type them in" chosen; the "Start from a list" sheet open.
  const [typing, setTyping] = useState(false);
  const [starters, setStarters] = useState(false);
  const [photoOpen, setPhotoOpen] = useState(false);
  // Team: "Me and my team" chosen, so the list shows (before anyone is in it).
  const [teamOpen, setTeamOpen] = useState(false);
  const [savedName, setSavedName] = useState("");
  const [site, setSite] = useState<Site>({ slug: null, bookingOrigin: null, salonSite: null, live: false });
  const heading = useRef<HTMLHeadingElement>(null);
  // The team as saved: "Add me" after taking yourself out puts back that
  // same record (with its id), not a new one the server cannot match.
  const savedTeam = useRef<Stylist[]>([]);
  // What has been changed on this visit and not saved yet: only that is kept
  // in the browser, so a step merely looked at never overrides what is saved.
  const edited = useRef(new Set<keyof Draft>());
  // The step now, for an Undo pressed after it was left.
  const stepNow = useRef<OnboardingStep>("hours");
  stepNow.current = step;
  const busyNow = useRef(false);
  busyNow.current = busy;
  const stepError = useRef<HTMLParagraphElement>(null);
  // Not on the first load: the page's own first focus is fine there.
  const moved = useRef(false);

  const steps = useMemo(() => stepsFor(answersCustomers, askNames), [answersCustomers, askNames]);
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
          contactPhone: kept.contactPhone ?? st.contactPhone ?? "",
          businessHours: kept.businessHours ?? (st.businessHours?.length ? st.businessHours : STARTER_WEEK),
          services: kept.menu ? flattenMenu(menu) : (st.services ?? []),
          menu,
          teamMembers: kept.teamMembers ?? st.teamMembers ?? [],
          salonFaq: st.salonFaq ?? "",
          ownerName: o.ownerName ?? "",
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
        const names = !d.businessName.trim() || !d.ownerName.trim();
        setAskNames(names);
        setOwnerName(o.ownerName);
        setOwnerUserId(o.ownerUserId ?? null);
        setVoiceEnabled(Boolean(o.voiceEnabled));
        // Back where they left off: the furthest step they reached, but never
        // past one still to do. A first visit starts at the names when one is
        // missing (a salon that signed itself up), else at the hours.
        const own = stepsFor(answers, names);
        // Work kept in the browser is not saved: back at the first step that has
        // some, where Next saves it, never at a last look showing it as if it were.
        const unsaved = own.find((x) =>
          x === "hours" ? kept.businessHours : x === "services" ? kept.menu : x === "team" ? kept.teamMembers : x === "details" ? kept.contactPhone !== undefined : false
        );
        if (kept.menu) edited.current.add("menu");
        if (kept.teamMembers) edited.current.add("teamMembers");
        if (kept.businessHours) edited.current.add("businessHours");
        if (kept.contactPhone !== undefined) edited.current.add("contactPhone");
        const reached = unsaved ?? (own.includes(o.step) ? (o.step as OnboardingStep) : null);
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
    // The page's own top, not the old step's: under the sticky bar otherwise.
    document.querySelector("main")?.parentElement?.scrollTo({ top: 0 });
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
      const target =
        p.at === "contact" ? document.getElementById("contact")
        : p.at === "name" ? document.getElementById("salon-name")
        : p.at === "ownerName" ? document.getElementById("owner-name")
        : stepError.current;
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
      case "salon": {
        const ownerNow = d.ownerName.trim();
        if (!(await put("/api/onboarding", { name: d.businessName, ownerName: ownerNow }))) return false;
        setSavedName(d.businessName);
        setOwnerName(ownerNow);
        // The menu and the account page read the salon's name from the session.
        // (Given something, or update() only reads the cookie again.)
        await refreshSession({ refresh: true }).catch(() => {});
        return true;
      }
      case "hours": {
        const ok = Boolean(await put("/api/settings", { businessHours: d.businessHours }));
        if (ok) forget("businessHours");
        return ok;
      }
      case "details": {
        // Sent empty too, so a number taken out is taken out.
        const ok = Boolean(await put("/api/settings", { contactPhone: d.contactPhone }));
        if (ok) forget("contactPhone");
        return ok;
      }
      case "services": {
        // Groups emptied by removing their rows are not kept (one with finishes is: Settings made it).
        const menu = {
          ...d.menu,
          treatments: d.menu.treatments.filter((tr) => tr.kinds.some((k) => k.name.trim()) || tr.finishes.length || tr.extras.length),
        };
        const ok = Boolean(await put("/api/settings", { menu }));
        if (ok) forget("menu");
        return ok;
      }
      case "team": {
        const sent = d.teamMembers.filter((m) => m.name.trim());
        // The ids this page has seen: leaving all of them out ("Just me" after a team) is meant, not stale.
        const teamSeen = savedTeam.current.flatMap((m) => (m.id ? [m.id] : []));
        const res = await put("/api/settings", { teamMembers: sent, teamSeen });
        if (!res) {
          // Refused as out of date: the reload it asks for starts from what is saved, not this copy.
          forget("teamMembers");
          return false;
        }
        forget("teamMembers");
        // As saved, with the ids given to anyone new, so a later change keeps them the same people.
        const saved = (res.settings as { teamMembers?: Stylist[] } | undefined)?.teamMembers ?? sent;
        savedTeam.current = saved;
        setDraft((cur) => (cur ? { ...cur, teamMembers: saved } : cur));
        return true;
      }
      case "about":
        return Boolean(await put("/api/settings", { salonFaq: d.salonFaq }));
      case "ready":
        return true;
    }
  }

  /** The long steps' unsaved work, out of the browser once saved. */
  function forget(part: keyof Kept) {
    edited.current.delete(part);
    const kept = readKept(ownerUserId);
    delete kept[part];
    writeKept(ownerUserId, kept);
  }

  // A check's message goes once what it asked for is done (the hours put
  // right, someone added), rather than staying to contradict the page.
  useEffect(() => {
    const clash = step === "services" && draft ? plainClashes(draft.menu).length > 0 : false;
    if (problem?.check && draft && stepProblem(step, draft) === null && !clash) setProblem(null);
  }, [problem, draft, step]);

  // The price list and team as typed, kept until their step is saved.
  useEffect(() => {
    if (!draft) return;
    const field = step === "services" ? "menu" : step === "team" ? "teamMembers" : step === "hours" ? "businessHours" : step === "details" ? "contactPhone" : null;
    if (!field || !edited.current.has(field)) return;
    const part: Kept | null =
      step === "services"
        ? { menu: draft.menu }
        : step === "team"
          ? { teamMembers: draft.teamMembers }
          : step === "hours"
            ? { businessHours: draft.businessHours }
            : step === "details"
              ? { contactPhone: draft.contactPhone }
              : null;
    if (part) writeKept(ownerUserId, { ...readKept(ownerUserId), ...part });
  }, [draft, step, ownerUserId]);

  async function next() {
    if (!draft || busy) return;
    // Two services with one name: only one could be booked; said, not saved.
    // (Said once, in the list beside the rows; only what the list can fix blocks.)
    if (step === "services" && plainClashes(draft.menu).length) {
      const clash = plainClashes(draft.menu);
      setProblem(null);
      // To the second of the two, marked in the list, where it is renamed.
      const key = (n: string) => n.trim().replace(/\s+/g, " ").toLowerCase();
      requestAnimationFrame(() => {
        const rows = [...document.querySelectorAll<HTMLInputElement>("input[id^=name-]")].filter((x) => key(x.value) === key(clash[0]));
        rows.at(-1)?.focus();
      });
      return;
    }
    const wrong = stepProblem(step, draft);
    if (wrong) {
      const day = wrong === "hoursOrder" ? wrongWayDay(draft.businessHours) : null;
      // Several days wrong at once: the usual times, as the screen shows them.
      const pair = usualHours(draft.businessHours);
      const several = toMinutes(pair.open) >= toMinutes(pair.close);
      show({
        text:
          day !== null && several
            ? t("onbh.wrongWay")
            : day !== null
              ? t("onb.err.hoursOrder", { day: t(`day.${day}` as MessageKey) })
              : t(`onb.err.${wrong}` as MessageKey),
        at: wrong === "name" ? "name" : wrong === "ownerName" ? "ownerName" : "step",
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
        // The address as it is now: a rename on the last look moves it (until the page is live).
        try {
          const r = await apiFetch("/api/settings");
          if (!r.ok) throw new Error("settings");
          const fresh = await r.json();
          setSite((cur) => ({
            ...cur,
            slug: fresh.organizationSlug ?? cur.slug,
            bookingOrigin: fresh.bookingOrigin ?? null,
            salonSite: fresh.salonSite ?? null,
          }));
        } catch {
          // The address shown may be the old one; the page itself is right.
        }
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
    for (const k of Object.keys(patch)) edited.current.add(k as keyof Draft);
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
  const isOwner = (m: Stylist) =>
    Boolean((ownerUserId && m.userId === ownerUserId) || (ownerName && m.name.trim().toLowerCase() === ownerName.trim().toLowerCase()));
  const meInTeam = ownerName ? d.teamMembers.some(isOwner) : true;
  /** The owner as a team member: their saved record (with its id) if there is one. */
  const ownerMember = (): Stylist =>
    d.teamMembers.find(isOwner) ??
    savedTeam.current.find(isOwner) ?? { name: ownerName ?? "", role: "", workingDays: [], services: [], ...(ownerUserId ? { userId: ownerUserId } : {}) };
  /** "Just me": the owner alone. Anyone else already added goes only once that is confirmed. */
  async function chooseJustMe() {
    const others = d.teamMembers.filter((m) => !isOwner(m) && m.name.trim());
    if (
      others.length &&
      !(await confirm({
        title: others.length === 1 ? t("onbt.dropTitle1", { name: others[0].name }) : t("onbt.dropTitle", { n: others.length }),
        body: others.map((m) => m.name).join(", "),
        confirmLabel: t("onbt.dropConfirm"),
        destructive: true,
      }))
    )
      return;
    setTeamOpen(false);
    set({ teamMembers: [ownerMember()] });
    // Chosen: on to Next.
    requestAnimationFrame(() => document.getElementById("onboarding-next")?.focus());
  }
  // "Just me" is the owner alone; anything else is a team.
  const justMe = d.teamMembers.length === 1 && isOwner(d.teamMembers[0]);
  const showTeam = !ownerName || teamOpen || (d.teamMembers.length > 0 && !justMe);
  // Services: the three ways in until there is something to list.
  const hasRows = d.menu.treatments.some((tr) => tr.kinds.length > 0);
  const choosing = !hasRows && !typing;
  const have = new Set(d.services.map((s) => s.name.trim().toLowerCase()));

  // Enter in a box goes on, as it does in a form (not in a text area, not in
  // a drawer, which has its own Done, and not where the box used it itself).
  const enterGoesOn = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const el = e.target as HTMLElement;
    if (e.defaultPrevented || e.key !== "Enter" || e.shiftKey || el.tagName !== "INPUT" || (el as HTMLInputElement).type === "checkbox") return;
    // Not on the last look: Enter in the name there would finish setting up.
    if (step === "ready") return;
    if (el.closest("[role=dialog]")) return;
    e.preventDefault();
    void next();
  };

  const choice =
    "flex w-full items-center gap-3 rounded-2xl border-[1.5px] bg-card px-4 py-3 text-left transition-colors hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";

  return (
    <Shell progress={{ at, total: steps.length, label: t("onb.step", { n: at + 1, total: steps.length }) }} onBack={at > 0 && !returning && !busy ? () => go(steps[at - 1]) : undefined}>
      <div id="onboarding-top" className="mx-auto w-full max-w-2xl px-4 pb-28 pt-4 md:pt-8" onKeyDown={enterGoesOn}>
        <h1 ref={heading} tabIndex={-1} className="font-heading text-[22px] font-semibold leading-tight outline-none md:text-2xl">
          {t(`onb.${step}.title` as MessageKey)}
        </h1>

        {/* What stops this step, at its top, and focused when said. */}
        {problem?.at === "step" && (
          <p
            ref={stepError}
            id="step-error"
            role="alert"
            tabIndex={-1}
            className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] font-medium text-red-800 outline-none"
          >
            {problem.text}
          </p>
        )}

        <div className="mt-5 space-y-5">
          {step === "salon" && (
            <>
              <p className="text-sm text-muted-foreground">{t("onb.salon.intro")}</p>
              <div>
                <label htmlFor="salon-name" className="text-sm font-medium">{t("onb.salonName")}</label>
                <Input
                  id="salon-name"
                  value={d.businessName}
                  onChange={(e) => set({ businessName: e.target.value })}
                  autoComplete="organization"
                  maxLength={80}
                  aria-invalid={problem?.at === "name" || undefined}
                  aria-describedby={problem?.at === "name" ? "names-error" : "salon-name-hint"}
                  className="mt-1 h-11"
                />
                {problem?.at === "name" ? (
                  <p id="names-error" role="alert" className="mt-1 text-[13px] font-medium text-destructive">{problem.text}</p>
                ) : (
                  <p id="salon-name-hint" className="mt-1 text-xs text-muted-foreground">{t("onb.salonNameHint")}</p>
                )}
              </div>
              <div>
                <label htmlFor="owner-name" className="text-sm font-medium">{t("onb.ownerName")}</label>
                <Input
                  id="owner-name"
                  value={d.ownerName}
                  onChange={(e) => set({ ownerName: e.target.value })}
                  autoComplete="name"
                  maxLength={100}
                  aria-invalid={problem?.at === "ownerName" || undefined}
                  aria-describedby={problem?.at === "ownerName" ? "owner-error" : undefined}
                  className="mt-1 h-11"
                />
                {problem?.at === "ownerName" && (
                  <p id="owner-error" role="alert" className="mt-1 text-[13px] font-medium text-destructive">{problem.text}</p>
                )}
              </div>
              <p className="text-xs text-muted-foreground">{t("onb.salon.joining")}</p>
            </>
          )}

          {step === "hours" && <WeekHours value={d.businessHours} onChange={(businessHours) => set({ businessHours })} />}

          {step === "services" && (
            <>
              {choosing ? (
                // Three ways in, all on one screen: a photo, a list to tick, or typing.
                <div className="space-y-2.5" data-testid="services-ways">
                  <button type="button" onClick={() => setPhotoOpen(true)} className={cn(choice, "border-primary")}>
                        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground">
                          <Camera className="h-5 w-5" aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="block font-semibold">{t("onbs.photo")}</span>
                          <span className="block text-[13px] text-muted-foreground">{t("onbs.photoHint")}</span>
                        </span>
                      </button>
                  <button type="button" onClick={() => setStarters(true)} className={cn(choice, "border-input")}>
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-tea-green-900 text-tea-green-200">
                      <ListChecks className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold">{t("onbs.list")}</span>
                      <span className="block text-[13px] text-muted-foreground">{t("onbs.listHint")}</span>
                    </span>
                  </button>
                  <button type="button" onClick={() => setTyping(true)} className={cn(choice, "border-input")}>
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-tea-green-900 text-tea-green-200">
                      <Keyboard className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-semibold">{t("onbs.type")}</span>
                      <span className="block text-[13px] text-muted-foreground">{t("onbs.typeHint")}</span>
                    </span>
                  </button>
                </div>
              ) : (
                <>
                  <QuickServices
                    menu={d.menu}
                    startTyping={typing}
                    onChange={(menu) => set({ menu, services: flattenMenu(menu) })}
                    update={(change) =>
                      setDraft((cur) => {
                        // Pressed after the step was saved and left: it would change only this screen.
                        // Or while it is being saved: the save would leave it out and forget it.
                        if (!cur || stepNow.current !== "services" || busyNow.current) return cur;
                        edited.current.add("menu");
                        const menu = change(cur.menu);
                        return { ...cur, menu, services: flattenMenu(menu) };
                      })
                    }
                  />
                  {/* The other ways in, still to hand once the list has begun. */}
                  <div className="flex flex-wrap gap-x-4">
                    <button type="button" onClick={() => setPhotoOpen(true)} className="inline-flex h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                          <Camera className="h-4 w-4" aria-hidden />
                          {t("onbs.morePhoto")}
                        </button>
                    <button type="button" onClick={() => setStarters(true)} className="inline-flex h-11 items-center gap-1.5 rounded-lg px-1 text-sm font-semibold text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
                      <ListChecks className="h-4 w-4" aria-hidden />
                      {t("onbs.moreList")}
                    </button>
                  </div>
                  {named.length >= 3 && <p className="text-xs text-muted-foreground">{t("onbs.later")}</p>}
                </>
              )}
              {/* One photo dialog for both ways to it: it stays open while the list it fills appears. */}
              <ServicesImport
                open={photoOpen}
                onOpenChange={setPhotoOpen}
                trigger={() => null}
                services={d.services}
                onApply={(services) => {
                  const menu = addServicesToMenu(d.menu, services);
                  set({ menu, services: flattenMenu(menu) });
                }}
              />
              <StarterPicker
                open={starters}
                onOpenChange={setStarters}
                have={have}
                onAdd={(kind, picked) => {
                  const added = startersAsServices(kind, picked, lang);
                  const menu = addServicesToMenu(d.menu, added);
                  set({ menu, services: flattenMenu(menu) });
                  // The prices come next: to the price of the first one just added,
                  // after the sheet has closed and handed focus back.
                  const names = new Set(added.map((x) => x.name.toLowerCase()));
                  setTimeout(() => {
                    const row = [...document.querySelectorAll<HTMLInputElement>("input[id^=name-]")].find((x) => names.has(x.value.trim().toLowerCase()));
                    if (row) document.getElementById(row.id.replace("name-", "price-"))?.focus();
                  }, 260);
                }}
              />
            </>
          )}

          {step === "team" && (
            <>
              {ownerName && (
                <div role="group" aria-label={t("onb.team.title")} className="grid gap-2.5">
                  <button
                    type="button"
                    aria-pressed={justMe && !teamOpen}
                    onClick={() => void chooseJustMe()}
                    className={cn(choice, justMe && !teamOpen ? "border-primary bg-tea-green-900" : "border-input")}
                  >
                    <UserRound className="h-5 w-5 shrink-0 text-tea-green-200" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{t("onbt.me")}</span>
                      <span className="block text-[13px] text-muted-foreground">{t("onbt.meHint")}</span>
                    </span>
                    {justMe && !teamOpen && <Check className="h-5 w-5 shrink-0 text-primary" aria-hidden />}
                  </button>
                  <button
                    type="button"
                    aria-pressed={showTeam}
                    onClick={() => setTeamOpen(true)}
                    className={cn(choice, showTeam ? "border-primary bg-tea-green-900" : "border-input")}
                  >
                    <Users className="h-5 w-5 shrink-0 text-tea-green-200" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold">{t("onbt.team")}</span>
                      <span className="block text-[13px] text-muted-foreground">{t("onbt.teamHint")}</span>
                    </span>
                    {showTeam && <Check className="h-5 w-5 shrink-0 text-primary" aria-hidden />}
                  </button>
                </div>
              )}
              {showTeam && (
                <>
                  {!meInTeam && ownerName && (
                    <div className="flex flex-wrap items-center gap-3 rounded-2xl border bg-card p-3" data-testid="add-me">
                      <p className="min-w-0 flex-1 text-sm font-medium">{t("onb.addMeQ")}</p>
                      <Button
                        type="button"
                        variant="outline"
                        className="h-11"
                        onClick={() => {
                          set({ teamMembers: [ownerMember(), ...d.teamMembers] });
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
            </>
          )}

          {step === "details" && (
            <div>
              <label htmlFor="contact" className="text-sm font-medium">{t("onb.phoneOptional")}</label>
              <Input
                id="contact"
                type="tel"
                autoComplete="tel"
                inputMode="tel"
                placeholder="07700 900123"
                value={d.contactPhone}
                onChange={(e) => set({ contactPhone: e.target.value })}
                aria-invalid={problem?.at === "contact" || undefined}
                aria-describedby={problem?.at === "contact" ? "contact-error" : undefined}
                className="mt-1 h-11 placeholder:text-muted-foreground"
              />
              {problem?.at === "contact" && (
                <p id="contact-error" className="mt-1.5 text-[13px] font-medium text-destructive">
                  {problem.text}
                </p>
              )}
            </div>
          )}

          {step === "about" && (
            <div className="space-y-2">
              <Textarea
                aria-label={t("onb.aboutLabel")}
                value={d.salonFaq}
                maxLength={SALON_FAQ_MAX}
                rows={7}
                placeholder={t("onb.aboutPlaceholder")}
                onChange={(e) => set({ salonFaq: e.target.value })}
                className="min-h-36"
              />
              <p className="text-xs text-muted-foreground">{t("onb.aboutHint")}</p>
            </div>
          )}

          {step === "ready" && (
            <>
              {/* The name, asked in the first step (or set by Kikai), can be changed here. */}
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
                  className="mt-1 h-11"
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
                      weekSummary(),
                    ],
                    [
                      "services",
                      named.length === 1 ? t("onb.servicesCount1") : t("onb.servicesCount", { n: named.length }),
                      [named.map((s) => s.name).slice(0, 4).join(", "), named.length > 4 ? t("onb.more", { n: named.length - 4 }) : ""].filter(Boolean).join(" "),
                      // Prices are optional, but worth a look before clients see the list: a line of its own.
                      named.some((s) => s.priceMinor === null) ? t("onb.noPrice", { n: named.filter((s) => s.priceMinor === null).length }) : "",
                    ],
                    [
                      "team",
                      d.teamMembers.length === 1 ? t("onb.teamCount1") : t("onb.teamCount", { n: d.teamMembers.length }),
                      d.teamMembers.map((m) => m.name).join(", "),
                    ],
                    ["details", t("onb.details.title"), d.contactPhone.trim() || t("onb.contactNone")],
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
                  ] as [OnboardingStep, string, string, string?][]
                ).map(([s, head, detail, note]) => (
                  <li key={s} className="flex items-center gap-2 py-1 pl-4 pr-1">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{head}</p>
                      {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
                      {note && <p className="text-xs font-medium text-foreground">{note}</p>}
                    </div>
                    <Button
                      variant="ghost"
                      className="h-11"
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

      {/* Always in reach, however long the step: full width, under a thumb. */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80">
        <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-4 pb-[max(0.625rem,env(safe-area-inset-bottom))] pt-2.5">
          {step === "about" && !d.salonFaq.trim() && !returning ? (
            <Button variant="ghost" className="h-12" onClick={() => go(steps[at + 1])} disabled={busy}>
              {t("onb.skip")}
            </Button>
          ) : null}
          <Button id="onboarding-next" className="h-12 flex-1 text-base" onClick={next} aria-disabled={busy || undefined}>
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
                {/* The address either way: before it is live, so "here" points at something. */}
                <span className={cn("mt-1.5 block break-all font-medium", live ? "text-foreground" : "text-muted-foreground")}>
                  {live ? url : t("onb.pageAt", { url })}
                </span>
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

/**
 * The frame: one slim bar (back, how far along, the language, and a menu with
 * Sign out), so a step has the screen to itself. The flags stay in sight:
 * someone who reads English badly never has to look for them.
 */
function Shell({
  children,
  progress,
  onBack,
}: {
  children: React.ReactNode;
  progress?: { at: number; total: number; label: string };
  onBack?: () => void;
}) {
  const { t } = useT();
  const square =
    "flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-foreground hover:bg-tea-green-900 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50";
  return (
    // scroll-pb: a field tabbed to is never left under the fixed bar at the bottom.
    // scroll-pt: nothing focused is hidden under the bar at the top.
    <div className="h-dvh scroll-pb-28 scroll-pt-14 overflow-y-auto bg-background">
      <header className="sticky top-0 z-20 border-b bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/80">
        <div className="mx-auto flex h-12 w-full max-w-2xl items-center gap-2 px-2">
          {onBack ? (
            <button type="button" onClick={onBack} aria-label={t("common.back")} className={square}>
              <ArrowLeft className="h-5 w-5" aria-hidden />
            </button>
          ) : (
            <span className="flex h-11 w-11 shrink-0 items-center justify-center">
              <BrandMark size="sm" alt="Kikai" />
            </span>
          )}
          {progress ? (
            <ol className="flex min-w-0 flex-1 gap-1" aria-label={progress.label}>
              {Array.from({ length: progress.total }, (_, i) => (
                <li
                  key={i}
                  className={cn("h-1.5 flex-1 rounded-full", i <= progress.at ? "bg-primary" : "bg-tea-green-700")}
                  aria-current={i === progress.at ? "step" : undefined}
                />
              ))}
            </ol>
          ) : (
            <span className="flex-1 font-heading font-semibold">Kikai</span>
          )}
          <LanguageFlags />
          <DropdownMenu>
            <DropdownMenuTrigger aria-label={t("onbt.menu")} className={square}>
              <MoreHorizontal className="h-5 w-5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem className="h-11" onClick={() => signOut({ callbackUrl: "/login" })}>
                <LogOut aria-hidden />
                {t("onb.signOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      <main>{children}</main>
    </div>
  );
}

