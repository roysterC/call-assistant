"use client";

/**
 * The online booking flow: service, time, name and mobile, booked.
 *
 * Built to ask as little as possible of someone on a phone. Choosing a
 * service or a time moves on by itself; who they see is a filter on the time
 * step ("Anyone" unless they pick); the only extra question is "had colour
 * here before?", and only for colour; name and mobile are filled in by the
 * phone and remembered for next time. A time that goes while they type is
 * answered with the nearest free ones, their details kept.
 *
 * Used on the salon's own site (/s/<slug>/book) and inside a salon's
 * existing website (/embed/book/<slug>, via public/book.js), where it tells
 * the page around it when a booking is made and how tall it is.
 */

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, Calendar, Check, ChevronDown, ChevronRight, ExternalLink, Info, LoaderCircle, MapPin, Plus, Search, X } from "lucide-react";
import { formatMoneyShort } from "@/lib/money";
import { canDoTogether, MAX_PER_VISIT, type PublicSalon, type PublicService } from "@/lib/online-booking/catalogue";
import type { DaySlots, PublicSlot } from "@/lib/online-booking/slots";
import { CREAM, INK, TEXT, displayStyle, salonFontVars } from "./fonts";
import type { DepositToPay } from "@/lib/online-booking";
import { HeldUntil, PolicyList } from "./pay-page";
import { usePayState, type HeardPay } from "./use-pay-state";
import { brandStyle, durationText, periodOf, PERIODS, timeText, dayLabel, longDay, icsFor } from "./format";
import styles from "./salon.module.css";

/** Pressed in, and filled ink, under the finger (salon.module.css). */
const PRESS = styles.press;
const PRESS_WIDE = styles.pressWide;
const PRESS_FILL = `${styles.press} active:bg-[#16121A] active:text-[#FFF4E8]`;
/** A round icon button in the header and the day strip. */
const ICON_BUTTON = `${styles.press} flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-[#F2E8DC] active:bg-[#E9DCCB]`;
/** "Change", "See other times": text buttons, still a thumb's width tall. */
const TEXT_BUTTON = `${styles.press} inline-flex min-h-11 items-center px-1 text-sm font-semibold active:opacity-60`;

type Step = "service" | "colour" | "time" | "details" | "pay" | "done";
type FlowMode = "page" | "popup" | "inline";

interface Booked {
  bookingNumber: number | null;
  start: string;
  service: string;
  stylist: string;
  name: string;
  texting: boolean;
  skinTest: boolean;
  /** Set: the time is held, and booked once this is paid. */
  deposit?: DepositToPay;
  /** Made by an earlier press of Confirm, for something other than what is on screen now. */
  earlier?: boolean;
}

/**
 * A key for one checkout, sent with every press of Confirm in it. If the
 * answer to the first is lost (a tunnel, a lift), the second is given the
 * booking the first one made instead of being told its own time has gone.
 * Not crypto.randomUUID, which a page embedding this over http has not got.
 */
function newCheckoutKey(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * What the client is booking: one treatment, or up to MAX_PER_VISIT done one
 * after another by one person, as one appointment. Shaped like a service so
 * the steps after the first need not care which.
 */
interface Visit extends PublicService {
  parts: PublicService[];
}

function visitOf(parts: PublicService[]): Visit | null {
  if (parts.length === 0) return null;
  if (parts.length === 1) return { ...parts[0], parts };
  const prices = parts.map((p) => p.priceMinor);
  return {
    // As the API takes it (pickPublicServices); the diary may list them longest first.
    name: parts.map((p) => p.name).join(" + "),
    durationMinutes: parts.reduce((n, p) => n + p.durationMinutes, 0),
    priceMinor: prices.every((x) => x !== null) ? (prices as number[]).reduce((n, x) => n + x, 0) : null,
    mode: "book",
    requiresPatchTest: parts.some((p) => p.requiresPatchTest),
    stylists: parts[0].stylists.filter((n) => parts.every((p) => p.stylists.includes(n))),
    doers: parts[0].doers.filter((d) => parts.every((p) => p.doers.includes(d))),
    parts,
  };
}

/** Why `s` can't join what's chosen, or null when it can. */
function whyNot(s: PublicService, chosen: PublicService[]): string | null {
  if (canDoTogether([...chosen, s])) return null;
  const clash = chosen.find((c) => !canDoTogether([c, s]));
  return clash
    ? `Not with your ${clash.name}: nobody here does both. Book it on its own.`
    : "Nobody here does all of these in one visit. Book it on its own.";
}

const DETAILS_KEY = "kikai-book-details";

function readDetails(): { name: string; phone: string } {
  try {
    const v = JSON.parse(localStorage.getItem(DETAILS_KEY) ?? "null");
    if (v && typeof v.name === "string" && typeof v.phone === "string") return v;
  } catch {
    // Private browsing or blocked storage: the phone's autofill still helps.
  }
  return { name: "", phone: "" };
}

function saveDetails(d: { name: string; phone: string }) {
  try {
    localStorage.setItem(DETAILS_KEY, JSON.stringify(d));
  } catch {
    // As above.
  }
}

/**
 * What's in the history entry already, kept beside the step: Next.js marks
 * its own entries, and treats one without its mark as not its own and
 * reloads the page on "back", which would lose everything chosen.
 */
function ownState(): Record<string, unknown> {
  const s: unknown = window.history.state;
  return s && typeof s === "object" ? (s as Record<string, unknown>) : {};
}

/** To the page around the embed, if there is one. */
function tellHost(message: Record<string, unknown>) {
  if (typeof window === "undefined" || window.parent === window) return;
  window.parent.postMessage({ source: "kikai-book", ...message }, "*");
}

export function BookingFlow({
  salon,
  takesBookings,
  mode = "page",
  initialService,
  initialTreatment,
  initialStylist,
  initialStart,
  homeHref,
}: {
  salon: PublicSalon;
  takesBookings: boolean;
  mode?: FlowMode;
  initialService?: string | null;
  /** A treatment ("BIAB") from a tile on the salon's page: the first step shows only its services. */
  initialTreatment?: string | null;
  initialStylist?: string | null;
  /**
   * A time already chosen ("Next free" on the salon's site): the flow opens
   * on name and mobile. Not for colour, which must ask its question first.
   */
  initialStart?: string | null;
  /** Where "back" from the first step goes on the salon's own site. */
  homeHref?: string;
}) {
  const preset = useMemo(
    () => salon.services.find((s) => s.name.toLowerCase() === (initialService ?? "").toLowerCase()) ?? null,
    [salon.services, initialService]
  );
  const [chosen, setChosen] = useState<PublicService[]>(() => (preset ? [preset] : []));
  const service = useMemo(() => visitOf(chosen), [chosen]);
  // The first step again, to add a treatment to the ones chosen.
  const [adding, setAdding] = useState(false);
  const [treatment, setTreatment] = useState<string | null>(() => {
    const t = (initialTreatment ?? "").trim().toLowerCase();
    return (t && salon.services.find((s) => s.category?.toLowerCase() === t)?.category) || null;
  });
  const [newClient, setNewClient] = useState(false);
  // "Book with Mai" on the salon's page comes with no service: keep Mai for
  // whichever service they pick, if she does it (pickService checks).
  const [stylist, setStylist] = useState<string | null>(() => {
    if (!initialStylist) return null;
    const pool = preset ? preset.stylists : salon.stylists.map((p) => p.name);
    return pool.find((s) => s.toLowerCase() === initialStylist.toLowerCase()) ?? null;
  });
  const presetSlot =
    preset && !preset.requiresPatchTest && initialStart && !Number.isNaN(Date.parse(initialStart))
      ? { start: new Date(initialStart).toISOString(), stylist: initialStylist ?? null }
      : null;
  const [slot, setSlot] = useState<PublicSlot | null>(presetSlot);
  const [step, setStepState] = useState<Step>(
    presetSlot ? "details" : preset ? (preset.requiresPatchTest ? "colour" : "time") : "service"
  );
  const [booked, setBooked] = useState<Booked | null>(null);
  // Kept here, not on the details step: going back for another time is still
  // the same checkout. Made when first sent, as the page itself is cached.
  const checkout = useRef<string | null>(null);

  // The browser's back button walks back through the steps. `depth` is how
  // many steps this flow has pushed, so "back" never leaves it by accident:
  // inside an embed that would take the salon's own page back a page.
  const depth = useRef(0);
  const isBooked = useRef(false);
  const setStep = useCallback((next: Step, opts: { adding?: boolean } = {}) => {
    setStepState(next);
    setAdding(Boolean(opts.adding));
    try {
      window.history.pushState({ ...ownState(), kikaiStep: next, kikaiAdding: Boolean(opts.adding) }, "");
      depth.current += 1;
    } catch {
      // Some embeds refuse history; the on-screen back still works.
    }
    rootRef.current?.scrollTo?.({ top: 0 });
    window.scrollTo?.({ top: 0 });
  }, []);
  useEffect(() => {
    try {
      window.history.replaceState({ ...ownState(), kikaiStep: step }, "");
    } catch {
      // As above.
    }
    const onPop = (e: PopStateEvent) => {
      depth.current = Math.max(0, depth.current - 1);
      // Once booked, going back must not bring the form up to book again.
      if (isBooked.current) return;
      const s = e.state?.kikaiStep as Step | undefined;
      if (s && s !== "done" && s !== "pay") {
        setStepState(s);
        setAdding(Boolean(e.state?.kikaiAdding));
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // Once: the first entry is whatever step the flow opened on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // An inline embed is as tall as what it shows, so the page around it grows.
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (mode !== "inline" || !rootRef.current) return;
    const el = rootRef.current;
    const report = () => tellHost({ type: "resize", height: Math.ceil(el.scrollHeight) });
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [mode]);

  const pickService = (s: PublicService) => {
    const next = adding ? [...chosen.filter((c) => c.name !== s.name), s] : [s];
    const v = visitOf(next)!;
    // Already asked "had this before?" for one already chosen: once is enough.
    const asked = adding && Boolean(service?.requiresPatchTest);
    setChosen(next);
    setSlot(null);
    if (stylist && !v.stylists.includes(stylist)) setStylist(null);
    setStep(v.requiresPatchTest && !asked ? "colour" : "time");
  };

  const removeService = (name: string) => {
    const next = chosen.filter((c) => c.name !== name);
    setChosen(next);
    setSlot(null);
    if (next.length === 0) setStep("service");
  };

  const canAdd =
    chosen.length > 0 &&
    chosen.length < MAX_PER_VISIT &&
    salon.services.some((s) => !chosen.includes(s) && canDoTogether([...chosen, s]));

  const back = () => {
    if (step === "service" && !adding) {
      if (mode === "popup") tellHost({ type: "close" });
      else if (homeHref) window.location.href = homeHref;
      return;
    }
    if (depth.current === 0) {
      // Opened part-way in: a "Book" link for one service goes back to the
      // list, a "Next free" time back to the other times.
      setStep(step === "details" || adding ? "time" : "service");
      return;
    }
    window.history.back();
  };

  /** Booked: said here, and to the website around an embed. */
  const finish = (b: Booked) => {
    setBooked(b);
    setStepState("done");
    tellHost({ type: "booked", bookingNumber: b.bookingNumber, service: b.service, start: b.start });
  };
  const again = () => {
    isBooked.current = false;
    setBooked(null);
    setSlot(null);
    setChosen([]);
    setTreatment(null);
    setStep("service");
  };

  const first = step === "service" && !adding;
  const stepNumber = first ? 1 : step === "service" || step === "colour" || step === "time" ? 2 : 3;

  const root = `${salonFontVars} ${styles.root} antialiased ${mode === "inline" ? "" : "h-dvh overflow-y-auto"}`;

  return (
    <div
      ref={rootRef}
      data-salon-root=""
      className={root}
      style={{ ...brandStyle(salon.brandColor, CREAM), background: CREAM, color: INK, fontFamily: TEXT }}
    >
      <div className="mx-auto flex min-h-full max-w-xl flex-col">
        {step !== "done" && step !== "pay" && (
          <header className="sticky top-0 z-10 border-b-[1.5px] border-[#16121A] bg-[#FFF4E8] px-2 pb-3 pt-2">
            <div className="flex items-center gap-1">
              {first && mode === "inline" ? (
                <span className="w-11" />
              ) : (
                <button
                  type="button"
                  onClick={back}
                  aria-label={first ? (mode === "popup" ? "Close" : `Back to ${salon.name}`) : "Back"}
                  className={ICON_BUTTON}
                >
                  {first && mode === "popup" ? <X className="h-5 w-5" /> : <ArrowLeft className="h-5 w-5" />}
                </button>
              )}
              <span className="flex-1 truncate font-bold">{salon.name}</span>
              <span className="pr-3 text-sm text-[#5A4F63]">Step {stepNumber} of 3</span>
              {mode === "popup" && !first && (
                <button
                  type="button"
                  onClick={() => tellHost({ type: "close" })}
                  aria-label="Close"
                  className={ICON_BUTTON}
                >
                  <X className="h-5 w-5" />
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5 px-3" aria-hidden="true">
              {[1, 2, 3].map((n) => (
                <span
                  key={n}
                  className="h-[5px] rounded-full"
                  style={{ background: n <= stepNumber ? INK : "#D9CCE3" }}
                />
              ))}
            </div>
          </header>
        )}

        <main className="flex-1 px-4 pb-8 pt-5">
          {!takesBookings ? (
            <NotTaking salon={salon} />
          ) : step === "service" ? (
            <ServiceStep
              salon={salon}
              treatment={adding ? null : treatment}
              current={chosen[chosen.length - 1] ?? null}
              chosen={adding ? chosen : []}
              onAll={() => setTreatment(null)}
              onPick={pickService}
            />
          ) : step === "colour" && service ? (
            <ColourStep
              service={service}
              onAnswer={(isNew) => {
                setNewClient(isNew);
                setSlot(null);
                setStep("time");
              }}
            />
          ) : step === "time" && service ? (
            <TimeStep
              salon={salon}
              service={service}
              newClient={newClient}
              stylist={stylist}
              onStylist={(s) => {
                setStylist(s);
                setSlot(null);
              }}
              onChangeService={() => setStep("service")}
              onRemove={removeService}
              onAdd={canAdd ? () => setStep("service", { adding: true }) : null}
              onPick={(s) => {
                setSlot(s);
                setStep("details");
              }}
            />
          ) : step === "details" && service && slot ? (
            <DetailsStep
              salon={salon}
              service={service}
              slot={slot}
              stylist={stylist}
              newClient={newClient}
              checkoutKey={() => (checkout.current ??= newCheckoutKey())}
              onSlot={setSlot}
              onChangeTime={back}
              onChangeService={() => setStep(chosen.length > 1 ? "time" : "service")}
              onBooked={(b) => {
                isBooked.current = true;
                checkout.current = null;
                setBooked(b);
                rootRef.current?.scrollTo?.({ top: 0 });
                if (!b.deposit) return finish(b);
                setStepState("pay");
                // On the salon's own page Stripe's simply opens. Inside
                // another website it cannot be shown, so that takes a tap.
                // One an earlier press made is shown here first: its time may not be the one just chosen.
                if (mode === "page" && !b.earlier) window.location.assign(b.deposit.checkoutUrl);
              }}
            />
          ) : step === "pay" && booked?.deposit ? (
            <PayStep
              salon={salon}
              booked={booked}
              deposit={booked.deposit}
              newTab={mode !== "page"}
              onPaid={(heard) => finish({ ...booked, texting: heard.textSent, deposit: heard.state === "paid" || heard.state === "saved" ? booked.deposit : undefined })}
              onAgain={again}
            />
          ) : step === "done" && booked ? (
            <DoneStep
              salon={salon}
              booked={booked}
              minutes={service?.durationMinutes ?? 60}
              onAgain={again}
              onClose={mode === "popup" ? () => tellHost({ type: "close" }) : undefined}
            />
          ) : (
            <ServiceStep
              salon={salon}
              treatment={adding ? null : treatment}
              current={chosen[chosen.length - 1] ?? null}
              chosen={adding ? chosen : []}
              onAll={() => setTreatment(null)}
              onPick={pickService}
            />
          )}
        </main>

        {mode !== "page" && (
          <footer className="px-4 pb-4 text-center text-xs text-[#5A4F63]">Online booking by Kikai</footer>
        )}
      </div>
    </div>
  );
}

function NotTaking({ salon }: { salon: PublicSalon }) {
  return (
    <div className="space-y-3 rounded-2xl border border-[#D9CCE3] p-5">
      <h1 className="m-0 text-[40px]" style={displayStyle}>Online booking is not open just now</h1>
      {salon.phone ? (
        <p className="text-[#3D3447]">
          Please ring us on{" "}
          <a className="font-semibold underline" href={`tel:${salon.phone}`}>
            {salon.phone}
          </a>{" "}
          to book.
        </p>
      ) : (
        <p className="text-[#3D3447]">Please contact the salon to book.</p>
      )}
    </div>
  );
}

function ServiceStep({
  salon,
  treatment,
  current,
  chosen,
  onAll,
  onPick,
}: {
  salon: PublicSalon;
  /** Only this treatment's services ("Which one?"), from a tile on the salon's page. */
  treatment: string | null;
  /** The one chosen before, coming back to change it: its group starts open. */
  current: PublicService | null;
  /** Adding to these: each is marked added, and what can't go with them is greyed out. */
  chosen: PublicService[];
  onAll: () => void;
  onPick: (s: PublicService) => void;
}) {
  const uid = useId();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>(() =>
    current ? { [current.category ?? "Other"]: true } : {},
  );
  const pool = treatment ? salon.services.filter((s) => s.category === treatment) : salon.services;
  const shown = pool.filter((s) => s.name.toLowerCase().includes(q.trim().toLowerCase()));
  // Headed by treatment while browsing; a search lists what matches as one.
  const headed = !treatment && !q.trim() && shown.some((s) => s.category);
  const item = (s: PublicService) =>
    chosen.length > 0 ? (
      <AddCard service={s} added={chosen.includes(s)} off={chosen.includes(s) ? null : whyNot(s, chosen)} onAdd={onPick} />
    ) : (
      <ServiceButton service={s} onPick={onPick} />
    );
  if (treatment) {
    return (
      <div className="space-y-4">
        <div className="space-y-1">
          <p className="text-sm font-bold uppercase tracking-wide text-[var(--brand-ink)]">{treatment}</p>
          <h1 className="m-0 text-[40px]" style={displayStyle}>Which one?</h1>
        </div>
        <ul className="space-y-2">
          {pool.map((s) => (
            <li key={s.name}>
              {item(s)}
            </li>
          ))}
        </ul>
        <button type="button" onClick={onAll} className={`${TEXT_BUTTON} text-[15px] text-[var(--brand-ink)] underline-offset-4 hover:underline`}>
          See all treatments
        </button>
      </div>
    );
  }
  const groups: { heading: string | null; services: PublicService[] }[] = [];
  for (const s of shown) {
    const heading = headed ? (s.category ?? "Other") : null;
    const g = groups.find((x) => x.heading === heading);
    if (g) g.services.push(s);
    else groups.push({ heading, services: [s] });
  }
  return (
    <div className="space-y-4">
      {chosen.length > 0 ? (
        <div className="space-y-1">
          <h1 className="m-0 text-[40px]" style={displayStyle}>Add a treatment</h1>
          <p className="m-0 text-[#3D3447]">
            With your <b className="text-[#16121A]">{listText(chosen.map((c) => c.name))}</b>. It&rsquo;ll be one
            visit, one after the other.
          </p>
        </div>
      ) : (
        <h1 className="m-0 text-[40px]" style={displayStyle}>What are you booking?</h1>
      )}
      {salon.services.length > 8 && (
        <label className="flex h-12 items-center gap-2.5 rounded-xl border-[1.5px] border-[#16121A] bg-white px-3.5">
          <Search className="h-4 w-4 text-[#5A4F63]" aria-hidden="true" />
          <span className="sr-only">Search services</span>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search services"
            className="h-full flex-1 bg-transparent text-base outline-none"
          />
        </label>
      )}
      {/* Under the salon's service categories where it has them, each
          closed until tapped (one group just shows); as one list otherwise. */}
      {headed && groups.length > 1 ? (
        <div className="flex flex-col gap-2.5 pt-1">
          {groups.map((g, gi) => {
            const key = g.heading ?? "Other";
            const isOpen = Boolean(open[key]);
            const panel = `${uid}-g-${gi}`;
            const priced = g.services.map((s) => s.priceMinor).filter((p): p is number => p !== null);
            const n = g.services.length;
            return (
              <section key={key} className="flex flex-col gap-2">
                <h2 className="m-0 text-base font-normal">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    aria-controls={panel}
                    onClick={() => setOpen((o) => ({ ...o, [key]: !isOpen }))}
                    className={`${PRESS_WIDE} flex min-h-[72px] w-full items-center gap-3 rounded-[20px] border-[1.5px] border-[#16121A] py-3 pl-[18px] pr-3.5 text-left ${
                      isOpen ? "bg-[#16121A] text-[#FFF4E8]" : "bg-transparent hover:bg-[#F2E8DC] active:bg-[#E9DCCB]"
                    }`}
                  >
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-[19px] font-bold leading-tight">{g.heading}</span>
                      <span className={`text-sm font-medium tabular-nums ${isOpen ? "text-[#D9CDE8]" : "text-[#5A4F63]"}`}>
                        {n} {n === 1 ? "treatment" : "treatments"}
                        {priced.length ? ` · from ${formatMoneyShort(Math.min(...priced))}` : ""}
                      </span>
                    </span>
                    <ChevronDown
                      aria-hidden="true"
                      className={`h-5 w-5 shrink-0 transition-transform duration-[250ms] ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                </h2>
                <ul
                  id={panel}
                  hidden={!isOpen}
                  className="m-0 list-none space-y-2 p-0 pb-2 animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none"
                >
                  {g.services.map((s) => (
                    <li key={s.name}>
                      {item(s)}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        groups.map((g) => (
          <section key={g.heading ?? "all"} className="space-y-2">
            {g.heading && <h2 className="pt-1 text-sm font-bold text-[#5A4F63]">{g.heading}</h2>}
            <ul className="space-y-2">
              {g.services.map((s) => (
                <li key={s.name}>
                  {item(s)}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      {shown.length === 0 && <p className="text-[#5A4F63]">Nothing matches &ldquo;{q}&rdquo;.</p>}
      {salon.services.some((s) => s.priceMinor !== null) && (
        <p className="text-xs text-[#5A4F63]">Prices are a guide: some treatments are priced after a consultation.</p>
      )}
    </div>
  );
}

/**
 * One service to choose, with its length and price. A service with a
 * description has a "Details" link under it that opens it in place; the card
 * itself still books.
 */
function ServiceButton({ service: s, onPick }: { service: PublicService; onPick: (s: PublicService) => void }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const pick = (
    <button
      type="button"
      onClick={() => onPick(s)}
      className={`${PRESS_WIDE} flex w-full items-center gap-3 text-left ${
        s.description
          ? "min-h-[56px] rounded-t-[19px] pb-1 pl-4 pr-3.5 pt-3 active:bg-[#FBF3EA]"
          : "min-h-[68px] rounded-[20px] border-[1.5px] border-[#D9CCE3] bg-white py-3 pl-4 pr-3.5 hover:-translate-y-px hover:border-[#16121A] active:border-[#16121A] active:bg-[#FBF3EA]"
      }`}
    >
      <span className="flex flex-1 flex-col gap-0.5">
        <span className="font-semibold">{s.name}</span>
        <span className="text-sm text-[#5A4F63]">
          {durationText(s.durationMinutes)}
          {s.requiresPatchTest ? " · patch test for new clients" : ""}
        </span>
      </span>
      {s.priceMinor !== null && <span className="font-semibold tabular-nums">{formatMoneyShort(s.priceMinor)}</span>}
      <ChevronRight className="h-4 w-4 text-[#5A4F63]" aria-hidden="true" />
    </button>
  );
  if (!s.description) return pick;
  return (
    <div className="rounded-[20px] border-[1.5px] border-[#D9CCE3] bg-white transition-colors duration-200 hover:border-[#16121A] has-[>button:first-child:active]:border-[#16121A]">
      {pick}
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={`${TEXT_BUTTON} mb-1 ml-3 gap-1.5 text-sm text-[#5A4F63] underline decoration-1 underline-offset-[3px]`}
      >
        {open ? "Hide details" : "Details"}
        <ChevronDown
          aria-hidden="true"
          className={`h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
        />
      </button>
      <p id={id} hidden={!open} className="m-0 max-w-[62ch] px-4 pb-3.5 text-sm leading-relaxed text-[#3D3447]">
        {s.description}
      </p>
    </div>
  );
}

/**
 * One service on the way to adding it to a visit: "+ Add", "Added" for one
 * already in it, or greyed out with why when one person can't do it as well.
 */
function AddCard({
  service: s,
  added,
  off,
  onAdd,
}: {
  service: PublicService;
  added: boolean;
  off: string | null;
  onAdd: (s: PublicService) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div
      className={`rounded-[20px] border-[1.5px] ${
        off ? "border-dashed border-[#A89BB4] text-[#6F6479]" : added ? "border-transparent" : "border-[#D9CCE3] bg-white"
      }`}
      style={added ? { background: "color-mix(in srgb, var(--brand) 14%, #fff)" } : undefined}
    >
      <div className="flex min-h-[68px] items-center gap-3 py-2.5 pl-4 pr-3">
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="font-semibold">{s.name}</span>
          <span className={`text-sm ${off ? "leading-snug" : "tabular-nums text-[#5A4F63]"}`}>
            {off ??
              `${durationText(s.durationMinutes)}${s.priceMinor !== null ? ` · ${formatMoneyShort(s.priceMinor)}` : ""}${
                s.requiresPatchTest ? " · patch test for new clients" : ""
              }`}
          </span>
        </span>
        {added ? (
          <span className="inline-flex min-h-11 shrink-0 items-center gap-1.5 px-3.5 text-[15px] font-semibold">
            <Check className="h-4 w-4" strokeWidth={2.6} aria-hidden="true" /> Added
          </span>
        ) : off ? null : (
          <button
            type="button"
            onClick={() => onAdd(s)}
            aria-label={`Add ${s.name}`}
            className={`${PRESS_FILL} inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border-[1.5px] border-[#16121A] pl-3 pr-3.5 text-[15px] font-semibold hover:bg-[#16121A] hover:text-[#FFF4E8]`}
          >
            <Plus className="h-[18px] w-[18px]" aria-hidden="true" /> Add
          </button>
        )}
      </div>
      {s.description && !off && (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
            className={`${TEXT_BUTTON} -mt-2 mb-1 ml-3 gap-1.5 text-sm text-[#5A4F63] underline decoration-1 underline-offset-[3px]`}
          >
            {open ? "Hide details" : "Details"}
            <ChevronDown
              aria-hidden="true"
              className={`h-3.5 w-3.5 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`}
            />
          </button>
          <p id={id} hidden={!open} className="m-0 max-w-[62ch] px-4 pb-3.5 text-sm leading-relaxed text-[#3D3447]">
            {s.description}
          </p>
        </>
      )}
    </div>
  );
}

/** "A", "A and B", "A, B and C". */
function listText(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function ColourStep({ service, onAnswer }: { service: PublicService; onAnswer: (isNew: boolean) => void }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <p className="text-sm text-[#5A4F63]">
          {service.name} · {durationText(service.durationMinutes)}
        </p>
        <h1 className="m-0 text-[40px]" style={displayStyle}>Had this with us before?</h1>
      </div>
      <button
        type="button"
        onClick={() => onAnswer(false)}
        className={`${PRESS_WIDE} flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border-2 bg-white px-5 py-3 text-left text-lg font-semibold active:bg-[#FBF3EA]`}
        style={{ borderColor: "var(--brand)" }}
      >
        Yes, I&rsquo;ve been before <ChevronRight className="h-5 w-5" aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={() => onAnswer(true)}
        className={`${PRESS_WIDE} flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl border-2 border-[#16121A] bg-white px-5 py-3 text-left text-lg font-semibold active:bg-[#FBF3EA]`}
      >
        No, it&rsquo;s my first time <ChevronRight className="h-5 w-5" aria-hidden="true" />
      </button>
      <p className="flex gap-3 rounded-2xl border border-[#D9CCE3] bg-[#F2E8DC] p-4 text-sm leading-relaxed">
        <Info className="mt-0.5 h-5 w-5 shrink-0 text-[#3D3447]" aria-hidden="true" />
        New clients need a quick patch test at the salon at least 48 hours before this treatment. We&rsquo;ll only
        show times that allow for it, and the salon will be in touch to arrange it.
      </p>
    </div>
  );
}

function TimeStep({
  salon,
  service,
  newClient,
  stylist,
  onStylist,
  onChangeService,
  onRemove,
  onAdd,
  onPick,
}: {
  salon: PublicSalon;
  service: Visit;
  newClient: boolean;
  stylist: string | null;
  onStylist: (s: string | null) => void;
  onChangeService: () => void;
  onRemove: (name: string) => void;
  /** Null when there's nothing more to add: the most for one visit, or nothing goes with them. */
  onAdd: (() => void) | null;
  onPick: (s: PublicSlot) => void;
}) {
  const [from, setFrom] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [day, setDay] = useState<string | null>(null);
  // The answer for one question (service, stylist, week, new or not); it is
  // loading while the answer on hand is for a different one.
  const key = [service.name, stylist ?? "", from ?? "", newClient ? "new" : ""].join("|");
  const [result, setResult] = useState<{
    key: string;
    data?: { days: DaySlots[]; from: string; next: string | null };
    error?: string;
  } | null>(null);
  const loading = result?.key !== key;
  const data = result?.data ?? null;
  const error = !loading ? (result?.error ?? null) : null;

  useEffect(() => {
    let live = true;
    const p = new URLSearchParams();
    for (const part of service.parts) p.append("service", part.name);
    if (stylist) p.set("stylist", stylist);
    if (from) p.set("from", from);
    if (newClient) p.set("newClient", "1");
    fetch(`/api/book/${salon.slug}/availability?${p}`)
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error || "Could not load times.");
        if (!live) return;
        // Open on the first day with space.
        const first = (body.days as DaySlots[]).find((d) => d.slots.length > 0);
        setDay(first?.date ?? body.days[0]?.date ?? null);
        setResult({ key, data: body });
      })
      .catch((e: Error) => {
        if (live) setResult({ key, data: result?.data, error: e.message || "Could not load times. Please try again." });
      });
    return () => {
      live = false;
    };
    // `result` is only read for the times already on screen when one fails.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [salon.slug, service.name, stylist, from, newClient, key]);

  const selected = data?.days.find((d) => d.date === day) ?? null;
  const noneThisWeek = data && data.days.every((d) => d.slots.length === 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3">
        <ul
          aria-label="Your treatments"
          className="m-0 flex list-none flex-col rounded-[18px] p-1 pl-4"
          style={{ background: "var(--brand)", color: "var(--brand-fg)" }}
        >
          {service.parts.map((p) => (
            <li key={p.name} className="flex min-h-14 items-center gap-2.5 border-current/25 [&+&]:border-t-[1.5px]">
              <span className="flex min-w-0 flex-1 flex-col py-1.5">
                <span className="font-semibold">{p.name}</span>
                <span className="text-sm tabular-nums opacity-85">
                  {durationText(p.durationMinutes)}
                  {p.priceMinor !== null ? ` · ${formatMoneyShort(p.priceMinor)}` : ""}
                </span>
              </span>
              {service.parts.length > 1 ? (
                <button
                  type="button"
                  onClick={() => onRemove(p.name)}
                  aria-label={`Remove ${p.name}`}
                  className={`${PRESS} flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-current/15 [--ring:var(--brand-fg)]`}
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              ) : (
                <button type="button" onClick={onChangeService} className={`${TEXT_BUTTON} px-3 font-bold underline underline-offset-4 [--ring:var(--brand-fg)]`}>
                  Change
                </button>
              )}
            </li>
          ))}
          {service.parts.length > 1 && (
            <li className="flex justify-between gap-3 border-t-[1.5px] border-current py-2.5 pr-3 text-[15px] font-bold tabular-nums">
              <span>Together</span>
              <span>
                {durationText(service.durationMinutes)}
                {service.priceMinor !== null ? ` · ${formatMoneyShort(service.priceMinor)}` : ""}
              </span>
            </li>
          )}
        </ul>
        {onAdd ? (
          <button
            type="button"
            onClick={onAdd}
            className={`${PRESS_FILL} inline-flex min-h-11 items-center gap-2 self-start rounded-full border-[1.5px] border-[#16121A] pl-3 pr-4 text-[15px] font-semibold hover:bg-[#16121A] hover:text-[#FFF4E8]`}
          >
            <Plus className="h-[18px] w-[18px]" aria-hidden="true" /> Add another treatment
          </button>
        ) : service.parts.length >= MAX_PER_VISIT ? (
          <p className="m-0 text-sm text-[#5A4F63]">That&rsquo;s the most for one booking. Ring us to book more.</p>
        ) : null}
      </div>

      <h1 className="m-0 text-[40px]" style={displayStyle}>When suits you?</h1>

      {salon.stylistChoice && service.stylists.length > 1 && (
        <WhoWith
          salon={salon}
          people={service.stylists}
          stylist={stylist}
          onStylist={onStylist}
          note={service.parts.length > 1 ? "Only people who do all of them, one after the other." : null}
        />
      )}

      {error ? (
        <p role="alert" className="rounded-2xl border border-orange-300 bg-orange-50 p-4 text-sm">
          {error}
        </p>
      ) : !data ? (
        <SlotsSkeleton />
      ) : (
        <>
          <div className="flex items-center gap-2">
            {history.length > 0 && (
              <button
                type="button"
                aria-label="Earlier days"
                onClick={() => {
                  const prev = history[history.length - 1];
                  setHistory(history.slice(0, -1));
                  setFrom(prev);
                }}
                className={`${ICON_BUTTON} -mx-1.5`}
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
            )}
            <div role="group" aria-label="Day" className="-mx-1 -my-1.5 flex flex-1 gap-2 overflow-x-auto px-1.5 py-1.5">
              {data.days.map((d) => {
                const on = d.date === day;
                const shut = d.slots.length === 0;
                return (
                  <button
                    key={d.date}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setDay(d.date)}
                    className={`${PRESS} flex h-[4.75rem] w-[3.9rem] shrink-0 flex-col items-center justify-center gap-0.5 rounded-[18px] border-[1.5px] tabular-nums ${
                      on
                        ? "border-[#16121A] bg-[#16121A] text-[#FFF4E8]"
                        : shut
                          ? "border-dashed border-[#A89BB4] text-[#7A6E85] active:bg-[#F2E8DC]"
                          : "border-[#16121A] bg-transparent active:bg-[#E9DCCB]"
                    }`}
                  >
                    <span className="text-xs font-medium">{dayLabel(d.date, salon.timeZone).dow}</span>
                    <span className="text-xl font-bold">{dayLabel(d.date, salon.timeZone).date}</span>
                    <span className="text-[0.7rem] font-medium">
                      {d.status === "closed" ? "Closed" : d.status === "off" ? "Not in" : d.status === "full" ? "Full" : `${d.slots.length} free`}
                    </span>
                  </button>
                );
              })}
            </div>
            {data.next && (
              <button
                type="button"
                aria-label="Later days"
                onClick={() => {
                  setHistory([...history, data.from]);
                  setFrom(data.next);
                }}
                className={`${ICON_BUTTON} -mx-1.5`}
              >
                <ChevronRight className="h-5 w-5" />
              </button>
            )}
          </div>

          {loading ? (
            <SlotsSkeleton />
          ) : noneThisWeek ? (
            <div className="space-y-3 rounded-2xl border border-[#D9CCE3] p-4">
              <p className="font-semibold">Nothing free these days{stylist ? ` with ${stylist}` : ""}.</p>
              <div className="flex flex-wrap gap-2">
                {data.next && (
                  <button
                    type="button"
                    onClick={() => {
                      setHistory([...history, data.from]);
                      setFrom(data.next);
                    }}
                    className={`${PRESS_FILL} h-11 rounded-full border-[1.5px] border-[#16121A] px-4 text-sm font-semibold`}
                  >
                    Try the next week
                  </button>
                )}
                {stylist && (
                  <button
                    type="button"
                    onClick={() => onStylist(null)}
                    className={`${PRESS_FILL} h-11 rounded-full border-[1.5px] border-[#16121A] px-4 text-sm font-semibold`}
                  >
                    Anyone available
                  </button>
                )}
              </div>
            </div>
          ) : selected && selected.slots.length > 0 ? (
            <section className="space-y-4">
              <h2 className="font-semibold">{longDay(selected.date, salon.timeZone)}</h2>
              {PERIODS.map((period) => {
                const slots = selected.slots.filter((s) => periodOf(s.start, salon.timeZone) === period);
                if (slots.length === 0) return null;
                return (
                  <div key={period} className="space-y-2">
                    <h3 className="text-sm text-[#5A4F63]">{period}</h3>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                      {slots.map((s) => (
                        <button
                          key={s.start}
                          type="button"
                          onClick={() => onPick(s)}
                          className={`${PRESS_FILL} h-[50px] rounded-[14px] border-[1.5px] border-[#16121A] bg-white text-base font-semibold tabular-nums hover:bg-[#16121A] hover:text-[#FFF4E8]`}
                        >
                          {timeText(s.start, salon.timeZone)}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
              <p className="text-sm text-[#5A4F63]">Tap a time to continue.</p>
            </section>
          ) : selected ? (
            <p className="rounded-2xl bg-[#F2E8DC] p-4 text-[#3D3447]">
              {selected.status === "closed"
                ? "We're closed that day."
                : selected.status === "off"
                  ? `${stylist ? `${stylist} isn't` : "No one who does this treatment is"} in that day.`
                  : "That day is fully booked."}{" "}
              Pick another day.
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

/**
 * Who with, on the time step: a filter, "Anyone" unless they pick. Where the
 * salon has put up team photos (Settings › Team), each person is their
 * face with their first name, and a line under says who the chosen one is;
 * without photos, a row of names.
 */
function WhoWith({
  salon,
  people,
  stylist,
  onStylist,
  note,
}: {
  salon: PublicSalon;
  people: string[];
  stylist: string | null;
  onStylist: (s: string | null) => void;
  /** Said under the row when choosing "Anyone". */
  note?: string | null;
}) {
  const member = (name: string) => salon.team.find((m) => m.name === name);
  const faces = people.some((n) => member(n)?.photo);
  if (!faces) {
    return (
      <div className="flex flex-col gap-1.5">
        <div role="group" aria-label="Who with" className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1.5">
        {[null, ...people].map((s) => {
          const on = stylist === s;
          return (
            <button
              key={s ?? "anyone"}
              type="button"
              aria-pressed={on}
              onClick={() => onStylist(s)}
              className={`${PRESS} h-11 shrink-0 rounded-full border-[1.5px] border-[#16121A] px-4 text-[15px] font-semibold ${
                on ? "bg-[#16121A] text-[#FFF4E8]" : "bg-transparent active:bg-[#E9DCCB]"
              }`}
            >
              {s ?? "Anyone"}
            </button>
          );
        })}
        </div>
        {note && !stylist && <p className="m-0 text-sm text-[#5A4F63]">{note}</p>}
      </div>
    );
  }
  const chosen = stylist ? member(stylist) : null;
  const about = !stylist
    ? (note ?? "Every free time, with whoever is in.")
    : [stylist, chosen?.role].filter(Boolean).join(" · ") + (chosen?.bio ? `. ${chosen.bio}` : "");
  return (
    <div className="flex flex-col gap-1.5">
      <div role="group" aria-label="Who with" className="-mx-4 flex gap-1 overflow-x-auto px-3 py-2 pointer-coarse:[scrollbar-width:none] pointer-coarse:[&::-webkit-scrollbar]:hidden">
        {[null, ...people].map((s) => {
          const on = stylist === s;
          const photo = s ? member(s)?.photo : null;
          return (
            <button
              key={s ?? "anyone"}
              type="button"
              aria-pressed={on}
              aria-label={s ?? "Anyone"}
              onClick={() => onStylist(s)}
              className={`${PRESS} flex w-[78px] shrink-0 flex-col items-center gap-1.5 rounded-2xl py-1 text-sm font-semibold`}
            >
              <span
                className={`block h-16 w-16 rounded-full border-[2.5px] p-[3px] transition-colors duration-200 motion-reduce:transition-none ${
                  on ? "border-[#16121A]" : "border-transparent"
                }`}
              >
                {s === null ? (
                  <span className="flex h-full w-full items-center justify-center rounded-full bg-[#EFE3FF]">
                    <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                      <path d="M12 0C13 8 16 11 24 12C16 13 13 16 12 24C11 16 8 13 0 12C8 11 11 8 12 0Z" fill="var(--brand-ink)" />
                    </svg>
                  </span>
                ) : photo ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={photo.src}
                    srcSet={photo.srcSet}
                    sizes="64px"
                    alt=""
                    width={64}
                    height={64}
                    decoding="async"
                    className="block h-full w-full rounded-full bg-[#E9DCCB] object-cover object-[50%_30%]"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-full w-full items-center justify-center rounded-full text-[22px]"
                    style={{ ...displayStyle, background: "var(--brand)", color: "var(--brand-fg)" }}
                  >
                    {s.trim().charAt(0)}
                  </span>
                )}
              </span>
              <span className={`max-w-full truncate px-0.5 ${on ? "underline decoration-2 underline-offset-4" : ""}`}>
                {s ? s.split(" ")[0] : "Anyone"}
              </span>
            </button>
          );
        })}
      </div>
      <p aria-live="polite" className="m-0 text-sm text-[#5A4F63]">
        {about}
      </p>
    </div>
  );
}

function SlotsSkeleton() {
  return (
    <div className="grid grid-cols-3 gap-2" aria-busy="true" aria-label="Loading times">
      {Array.from({ length: 9 }).map((_, i) => (
        <span key={i} className="h-12 animate-pulse rounded-xl bg-[#F2E8DC]" />
      ))}
    </div>
  );
}

function DetailsStep({
  salon,
  service,
  slot,
  stylist,
  newClient,
  checkoutKey,
  onSlot,
  onChangeTime,
  onChangeService,
  onBooked,
}: {
  salon: PublicSalon;
  service: Visit;
  slot: PublicSlot;
  stylist: string | null;
  newClient: boolean;
  /** This checkout's key (newCheckoutKey), the same each time it is asked for. */
  checkoutKey: () => string;
  onSlot: (s: PublicSlot) => void;
  onChangeTime: () => void;
  onChangeService: () => void;
  onBooked: (b: Booked) => void;
}) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [showNotes, setShowNotes] = useState(false);
  const [company, setCompany] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<{ code: string; error: string; alternatives?: PublicSlot[] } | null>(null);
  // The salon asks for a deposit: how much, and the terms, before they agree.
  // Asked of the server, which knows the client: who pays is the salon's choice.
  const [deposit, setDeposit] = useState<{ kind: string; amountMinor: number; policy: string[] } | null>(null);
  const terms = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (deposit) terms.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [deposit]);
  // It was worked out for these details: with others, it is asked again.
  useEffect(() => setDeposit(null), [name, phone, slot.start]);

  // Remembered from their last booking on this browser.
  useEffect(() => {
    const d = readDetails();
    if (d.name) setName((n) => n || d.name);
    if (d.phone) setPhone((p) => p || d.phone);
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sending) return;
    setSending(true);
    setProblem(null);
    try {
      const res = await fetch(`/api/book/${salon.slug}/bookings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          service: service.parts.length > 1 ? service.parts.map((p) => p.name) : service.name,
          start: slot.start,
          stylist: stylist ?? slot.stylist,
          name,
          phone,
          newClient,
          notes,
          company,
          ...(deposit ? { acceptDeposit: deposit.amountMinor } : {}),
          key: checkoutKey(),
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) {
        saveDetails({ name, phone });
        onBooked(body as Booked);
        return;
      }
      if (body.code === "deposit" && body.deposit) {
        setDeposit(body.deposit);
        return;
      }
      setProblem({
        code: body.code ?? "failed",
        error: body.error ?? "Sorry, that could not be booked. Please try again.",
        alternatives: body.alternatives,
      });
    } catch {
      // It may have been booked and only the answer lost: the key makes trying again safe.
      setProblem({
        code: "failed",
        error: "We lost the connection before hearing back. Try again: you won't be booked twice.",
      });
    } finally {
      setSending(false);
    }
  };

  const who = stylist ?? slot.stylist;
  const timeGone = problem && (problem.code === "taken" || problem.code === "too_soon");

  // The time going is told at the top of the form, which a phone has
  // usually scrolled past by the time they tap Confirm: bring it back.
  const gone = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (timeGone) gone.current?.scrollIntoView({ block: "nearest" });
  }, [timeGone]);

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      {timeGone ? (
        <div ref={gone} role="alert" className="scroll-mt-24 space-y-3 rounded-2xl border border-orange-300 bg-orange-50 p-4">
          <p className="font-bold">{problem.error}</p>
          {problem.alternatives && problem.alternatives.length > 0 ? (
            <>
              <p className="text-sm text-[#3D3447]">These are the closest. Tap one and we&rsquo;ll keep your details.</p>
              <div className="grid grid-cols-3 gap-2">
                {problem.alternatives.map((a) => (
                  <button
                    key={a.start}
                    type="button"
                    onClick={() => {
                      onSlot(a);
                      setProblem(null);
                    }}
                    className={`${PRESS_FILL} group flex h-14 flex-col items-center justify-center rounded-xl border-2 border-[#16121A] bg-white`}
                  >
                    <span className="font-bold">{timeText(a.start, salon.timeZone)}</span>
                    <span className="text-xs text-[#5A4F63] group-active:text-current">{shortDay(a.start, slot.start, salon.timeZone)}</span>
                  </button>
                ))}
              </div>
            </>
          ) : null}
          <button type="button" onClick={onChangeTime} className={`${TEXT_BUTTON} underline underline-offset-4`}>
            See other times
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[#D9CCE3] rounded-2xl border border-[#D9CCE3] px-4">
          <div className="flex items-center gap-3 py-3">
            <span className="flex flex-1 flex-col">
              <span className="text-sm text-[#5A4F63]">When</span>
              <span className="font-semibold">
                {longDay(dateIn(slot.start, salon.timeZone), salon.timeZone, true)}{" "}
                · {timeText(slot.start, salon.timeZone)}
              </span>
            </span>
            <button type="button" onClick={onChangeTime} className={`${TEXT_BUTTON} text-[var(--brand-ink)]`}>
              Change
            </button>
          </div>
          <div className="flex items-center gap-3 py-3">
            <span className="flex flex-1 flex-col">
              <span className="text-sm text-[#5A4F63]">{service.parts.length > 1 ? "Treatments" : "Service"}</span>
              <span className="font-semibold">
                {listText(service.parts.map((p) => p.name))}
                {who ? ` with ${who}` : ""}
              </span>
              <span className="text-sm text-[#5A4F63]">
                {durationText(service.durationMinutes)}
                {service.priceMinor !== null ? ` · ${formatMoneyShort(service.priceMinor)}, ${deposit && deposit.kind !== "card" ? `less the ${formatMoneyShort(deposit.amountMinor)} deposit, ` : ""}paid at the salon` : ""}
              </span>
            </span>
            <button type="button" onClick={onChangeService} className={`${TEXT_BUTTON} text-[var(--brand-ink)]`}>
              Change
            </button>
          </div>
        </div>
      )}

      <h1 className="m-0 text-[40px]" style={displayStyle}>Who&rsquo;s it for?</h1>

      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Your name</span>
        <input
          required
          autoComplete="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="h-[3.375rem] rounded-[14px] border-[1.5px] border-[#16121A] bg-white px-3.5 text-[1.05rem] outline-none focus:ring-4 focus:ring-[var(--brand)]/40"
        />
      </label>
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Mobile number</span>
        <input
          required
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          aria-invalid={problem?.code === "phone"}
          className="h-[3.375rem] rounded-[14px] border-[1.5px] border-[#16121A] bg-white px-3.5 text-[1.05rem] outline-none focus:ring-4 focus:ring-[var(--brand)]/40"
        />
        <span className="text-sm text-[#5A4F63]">We&rsquo;ll text your confirmation and a reminder before your visit.</span>
      </label>

      {/* Never shown to a person; a bot fills in every field. */}
      <label className="absolute -left-[9999px] h-px w-px overflow-hidden" aria-hidden="true">
        Company
        <input tabIndex={-1} autoComplete="off" value={company} onChange={(e) => setCompany(e.target.value)} />
      </label>

      {showNotes ? (
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">Note for the salon (optional)</span>
          <textarea
            value={notes}
            maxLength={500}
            rows={3}
            onChange={(e) => setNotes(e.target.value)}
            className="rounded-[14px] border-[1.5px] border-[#16121A] bg-white px-3.5 py-2.5 outline-none focus:ring-4 focus:ring-[var(--brand)]/40"
          />
        </label>
      ) : (
        <button
          type="button"
          onClick={() => setShowNotes(true)}
          className={`${TEXT_BUTTON} self-start text-[0.95rem] text-[var(--brand-ink)]`}
        >
          + Add a note for the salon
        </button>
      )}

      {deposit && (
        <div ref={terms} role="status" className="flex flex-col gap-3 rounded-2xl border-[1.5px] border-[#16121A] bg-white p-4">
          <p className="m-0 text-lg font-bold">
            {salon.name} asks {deposit.kind === "card" ? "you to save a card" : `for a ${formatMoneyShort(deposit.amountMinor)} deposit`}
          </p>
          <PolicyList lines={deposit.policy} />
        </div>
      )}

      <div className="sticky bottom-0 -mx-4 space-y-2 border-t-[1.5px] border-[#16121A] bg-[#FFF4E8] px-4 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-3">
        {/* Next to the button, where the eye is: lower down the form, a phone would hide it under this bar. */}
        {problem && !timeGone && (
          <p role="alert" className="rounded-xl border border-orange-300 bg-orange-50 p-3 text-sm">
            {problem.error}
          </p>
        )}
        <button
          type="submit"
          disabled={sending || Boolean(timeGone)}
          aria-busy={sending}
          className={`${PRESS} flex h-14 w-full items-center justify-center gap-2.5 rounded-full text-[1.05rem] font-semibold disabled:cursor-not-allowed ${
            sending ? "" : "disabled:opacity-50"
          }`}
          style={{ background: INK, color: CREAM }}
        >
          {sending && <LoaderCircle className="h-5 w-5 motion-safe:animate-spin" aria-hidden="true" />}
          {sending ? "Booking…" : deposit ? (deposit.kind === "card" ? "Save a card and book" : `Pay ${formatMoneyShort(deposit.amountMinor)} and book`) : "Confirm booking"}
        </button>
        <p className="text-center text-xs text-[#5A4F63]">
          {deposit
            ? deposit.kind === "card"
              ? "Nothing is taken now. On Stripe\u2019s secure page."
              : "Card, Apple Pay or Google Pay, on Stripe\u2019s secure page."
            : "No account needed. You\u2019ll get a text to confirm."}
        </p>
      </div>
    </form>
  );
}

function dateIn(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(iso)
  );
}

/** "Today", or the day, when an alternative is not on the day first chosen. */
function shortDay(iso: string, wanted: string, timeZone: string): string {
  const d = dateIn(iso, timeZone);
  if (d === dateIn(wanted, timeZone)) return "Same day";
  return dayLabel(d, timeZone).dow + " " + dayLabel(d, timeZone).date;
}

/**
 * Held, waiting for the deposit: a button to Stripe's page, then this page
 * hears it is paid by itself. Also what "back" from Stripe's page shows.
 */
function PayStep({
  salon,
  booked,
  deposit,
  newTab,
  onPaid,
  onAgain,
}: {
  salon: PublicSalon;
  booked: Booked;
  deposit: DepositToPay;
  /** Inside another website: Stripe's page opens beside it. */
  newTab: boolean;
  /** Paid, or let off ("booked") by the salon. */
  onPaid: (heard: HeardPay) => void;
  onAgain: () => void;
}) {
  const heard = usePayState(deposit.token, true);
  const card = deposit.kind === "card";
  const paid = heard?.state === "paid" || heard?.state === "saved" || heard?.state === "booked" ? heard : null;
  const over = heard !== null && heard.state !== "awaiting" && !paid;
  const done = useRef(onPaid);
  useEffect(() => {
    done.current = onPaid;
  });
  useEffect(() => {
    if (paid) done.current(paid);
  }, [paid]);
  if (over) {
    return (
      <div className="flex flex-col gap-4 pt-6">
        <h1 className="m-0 text-[40px]" style={displayStyle}>That time has gone</h1>
        <p className="m-0 text-[#3D3447]">
          {card
            ? "A card wasn\u2019t saved in time, so nothing is booked and nothing has been taken."
            : "The deposit wasn\u2019t paid in time, so nothing is booked. If you paid after that, you get it back in full."}
        </p>
        <button
          type="button"
          onClick={onAgain}
          className={`${PRESS} h-14 rounded-full text-[1.05rem] font-semibold`}
          style={{ background: INK, color: CREAM }}
        >
          Choose another time
        </button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6 pt-6">
      <div className="flex flex-col gap-2">
        <h1 className="m-0 text-[40px]" style={displayStyle}>{card ? "Save a card to book" : `Pay ${formatMoneyShort(deposit.amountMinor)} to book`}</h1>
        <p className="m-0 text-[#3D3447]">
          We&rsquo;re holding {timeText(booked.start, salon.timeZone)} on{" "}
          {longDay(dateIn(booked.start, salon.timeZone), salon.timeZone, false)} for you until{" "}
          <HeldUntil at={deposit.expiresAt} timeZone={salon.timeZone} />.
        </p>
        <EarlierTry booked={booked} salon={salon} />
      </div>
      <a
        href={newTab ? deposit.checkoutUrl : deposit.payUrl}
        {...(newTab ? { target: "_blank", rel: "noopener" } : {})}
        className={`${PRESS} flex h-14 items-center justify-center gap-2.5 rounded-full text-[1.05rem] font-semibold`}
        style={{ background: INK, color: CREAM }}
      >
        {card ? "Save my card" : "Pay the deposit"}
        {newTab && <ExternalLink className="h-5 w-5" aria-label="(opens in a new tab)" />}
      </a>
      {newTab && (
        <p className="m-0 flex items-center justify-center gap-2 text-sm text-[#5A4F63]" aria-live="polite">
          <LoaderCircle className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />
          Come back here once you&rsquo;ve {card ? "saved it" : "paid"}: this page will say you&rsquo;re booked.
        </p>
      )}
    </div>
  );
}

/** What they have is what an earlier press of Confirm made, not what they last chose. */
function EarlierTry({ booked, salon }: { booked: Booked; salon: PublicSalon }) {
  if (!booked.earlier) return null;
  return (
    <p className="rounded-xl border border-orange-300 bg-orange-50 p-3 text-sm">
      Your first try had already gone through, so this is the booking you have.
      {salon.phone ? " Ring us if you want to change it." : ""}
    </p>
  );
}

function DoneStep({
  salon,
  booked,
  minutes,
  onAgain,
  onClose,
}: {
  salon: PublicSalon;
  booked: Booked;
  /** How long it all takes, for the calendar. */
  minutes: number;
  onAgain: () => void;
  onClose?: () => void;
}) {
  const first = booked.name.split(/\s+/)[0];
  const ics = icsFor({
    start: booked.start,
    durationMinutes: minutes,
    title: `${booked.service} at ${salon.name}`,
    location: salon.address,
    description: booked.bookingNumber ? `Booking ${booked.bookingNumber}` : "",
  });
  return (
    <div className="flex flex-col gap-6 pt-6">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="flex h-[4.5rem] w-[4.5rem] items-center justify-center rounded-full" style={{ background: "var(--brand)", color: "var(--brand-fg)" }}>
          <Check className="h-9 w-9" strokeWidth={2.5} aria-hidden="true" />
        </span>
        <h1 className="m-0 text-[48px]" style={displayStyle} tabIndex={-1}>
          You&rsquo;re booked{first ? `, ${first}` : ""}
        </h1>
        <p className="text-[#5A4F63]">
          {booked.deposit ? (booked.deposit.kind === "card" ? "Your card is saved, and nothing has been taken. " : `Your ${formatMoneyShort(booked.deposit.amountMinor)} deposit is paid. `) : ""}
          {booked.texting ? "We're texting you the details." : "Keep a note of the details below."}
        </p>
        <EarlierTry booked={booked} salon={salon} />
      </div>

      <div className="space-y-4 rounded-[22px] border-[1.5px] border-[#16121A] bg-white p-5">
        {booked.bookingNumber !== null && (
          <div className="flex justify-between text-sm">
            <span className="text-[#5A4F63]">Booking number</span>
            <span className="font-bold tracking-wide">{booked.bookingNumber}</span>
          </div>
        )}
        <div className="space-y-1">
          <p className="text-[21px] font-bold tabular-nums">
            {longDay(dateIn(booked.start, salon.timeZone), salon.timeZone, true)}
            <br />
            {timeText(booked.start, salon.timeZone)}
          </p>
          <p>
            {listText(booked.service.split(" + "))}
            {booked.stylist ? ` with ${booked.stylist}` : ""}
          </p>
          {salon.address && <p className="text-sm text-[#5A4F63]">{salon.address}</p>}
        </div>
        {booked.skinTest && (
          <p className="flex gap-2 rounded-xl bg-[#F2E8DC] p-3 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#3D3447]" aria-hidden="true" />
            You&rsquo;ll need a skin test at the salon at least 48 hours before. The salon will be in touch to arrange it.
          </p>
        )}
        <div className="grid grid-cols-2 gap-2">
          <a
            href={`data:text/calendar;charset=utf-8,${encodeURIComponent(ics)}`}
            download="appointment.ics"
            className={`${PRESS_FILL} flex h-12 items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#16121A] text-[0.95rem] font-semibold`}
          >
            <Calendar className="h-4 w-4" aria-hidden="true" /> Add to calendar
          </a>
          {salon.address ? (
            <a
              href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${salon.name}, ${salon.address}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className={`${PRESS_FILL} flex h-12 items-center justify-center gap-2 rounded-xl border-[1.5px] border-[#16121A] text-[0.95rem] font-semibold`}
            >
              <MapPin className="h-4 w-4" aria-hidden="true" /> Directions
            </a>
          ) : salon.phone ? (
            <a
              href={`tel:${salon.phone}`}
              className={`${PRESS_FILL} flex h-12 items-center justify-center rounded-xl border-[1.5px] border-[#16121A] text-[0.95rem] font-semibold`}
            >
              Call the salon
            </a>
          ) : null}
        </div>
      </div>

      {salon.phone && (
        <p className="text-center text-sm text-[#5A4F63]">
          Need to change it? Ring us on{" "}
          <a className="font-semibold underline" href={`tel:${salon.phone}`}>
            {salon.phone}
          </a>
          .
        </p>
      )}

      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={onAgain}
          className={`${PRESS_FILL} h-12 rounded-full border-[1.5px] border-[#16121A] font-semibold`}
        >
          Book someone else
        </button>
        {onClose && (
          <button type="button" onClick={onClose} className={`${PRESS} h-12 rounded-full font-semibold text-[#3D3447] active:bg-[#F2E8DC]`}>
            Close
          </button>
        )}
      </div>
    </div>
  );
}
