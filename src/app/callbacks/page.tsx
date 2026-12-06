"use client";

/**
 * Callbacks: people waiting for the salon to ring them back.
 *
 * A list to work down, longest wait first, rather than a table: each one
 * says what they want in their own words, how long they have waited, where
 * they left it (a call, WhatsApp, Instagram…) and who it is for. Picking one
 * shows it in full beside the list (in a sheet on a phone) with Call, their
 * chat and Book, a little about them, and "How did it go?": a note first,
 * then Booked, Sorted and Not needed move it to Done (with an Undo in the
 * toast); No answer counts the try and keeps it.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarClock, RotateCw } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { callbacksChanged, usePendingCallbacks } from "@/lib/use-pending-callbacks";
import { useT } from "@/components/providers/language-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { EmptyState } from "@/components/ui/empty-state";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  CallbackCard,
  CallbackDetail,
  displayName,
  outcomeLabel,
  type CallbackRow,
  type DoneOutcome,
} from "@/components/callbacks/callback-parts";
import { cn } from "@/lib/utils";
import { useIsOnePane } from "@/lib/use-is-phone";

type View = "todo" | "done";
/** How often an open Callbacks page checks for new ones. */
const CHECK_MS = 60_000;
const ALL = "";

export default function CallbacksPage() {
  const { t } = useT();
  const { notify } = useDialogs();
  const [view, setView] = useState<View>("todo");
  // For an Undo pressed after the view has changed.
  const viewRef = useRef<View>("todo");
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  const [rows, setRows] = useState<CallbackRow[]>([]);
  const [timeZone, setTimeZone] = useState("Europe/London");
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // A phone or an upright tablet shows the one picked in a sheet over the list.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [forWho, setForWho] = useState(ALL);
  // Each callback's note, as typed and not yet saved: switching between them
  // (or a reload, a filter, an Undo) never moves one onto another.
  const [notes, setNotes] = useState<Record<string, string>>({});
  const noteFor = (id: string) => notes[id] ?? "";
  const forget = (id: string) =>
    setNotes((all) => {
      const { [id]: _gone, ...rest } = all;
      void _gone;
      return rest;
    });
  // What is being saved: an outcome's name, or "other" (no answer, an undo).
  const [busy, setBusy] = useState<string | null>(null);
  const [todoCount, setTodoCount] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const onePane = useIsOnePane();
  // The one open now, for a quiet reload (load, below) to keep open.
  const openId = useRef<string | null>(null);

  /**
   * The list. `quiet`: a check for new callbacks while the page is open, with
   * no loading state, and a failed answer left alone rather than shown.
   */
  const load = useCallback(async (v: View, quiet = false) => {
    if (!quiet) {
      setLoading(true);
      setFailed(false);
    }
    try {
      const res = await apiFetch(`/api/callbacks?view=${v}`);
      if (!res.ok) {
        if (quiet) return;
        throw new Error();
      }
      const data = await res.json();
      const list: CallbackRow[] = data.callbacks ?? [];
      // A new one arriving at the top does not swap what is open under them;
      // one dealt with elsewhere takes the note being typed for it with it.
      const open = openId.current;
      if (quiet && open) {
        if (list.some((r) => r.id === open)) setSelectedId((id) => id ?? open);
        else forget(open);
      }
      setRows(list);
      setTimeZone(data.timeZone ?? "Europe/London");
      if (v === "todo") setTodoCount(list.length);
      setNow(Date.now());
    } catch {
      if (!quiet) setFailed(true);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(view);
  }, [view, load]);

  // Opened from a notification (?c=…): that callback, open.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("c");
    if (!wanted) return;
    setSelectedId(wanted);
    setSheetOpen(true);
  }, []);

  // New callbacks show without a refresh: when the menu's count changes
  // (checked every minute, on focus, and at once on a push), every minute
  // while the page is on screen, and when the window comes back into focus.
  const pending = usePendingCallbacks(true);
  const seenPending = useRef(pending);
  useEffect(() => {
    if (pending === seenPending.current) return;
    seenPending.current = pending;
    void load(view, true);
  }, [pending, view, load]);
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === "visible") void load(view, true);
    };
    const timer = setInterval(check, CHECK_MS);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [view, load]);

  // The waits keep counting while the page is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  // Who they can be for: the names on the list, so a stylist can see just
  // theirs. The one chosen stays, even with nothing left for them, so the
  // filter can always be seen and turned off.
  const people = useMemo(
    () =>
      [...new Set([...rows.map((r) => r.assignedTo), forWho].filter((n) => n && n !== "Team" && n !== "Anyone"))].sort(),
    [rows, forWho]
  );
  const shown = useMemo(
    () => rows.filter((r) => forWho === ALL || r.assignedTo === forWho),
    [rows, forWho]
  );
  // On a wide screen the first is open from the start.
  const selected = shown.find((r) => r.id === selectedId) ?? shown[0] ?? null;
  useEffect(() => {
    openId.current = selected?.id ?? null;
  }, [selected]);

  function switchView(v: View) {
    setView(v);
    setSelectedId(null);
    setSheetOpen(false);
  }

  function pick(id: string) {
    setSelectedId(id);
    setSheetOpen(true);
  }

  /** The change, saved; its answer, or null when it failed (and said so). */
  async function patch(cb: CallbackRow, body: Record<string, unknown>, what: string): Promise<{ callback?: CallbackRow } | null> {
    setBusy(what);
    try {
      const res = await apiFetch("/api/callbacks", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: cb.id, ...body }),
      });
      if (!res.ok) throw new Error();
      callbacksChanged();
      return (await res.json().catch(() => ({}))) as { callback?: CallbackRow };
    } catch {
      notify(t("callbacks.saveFailed"));
      return null;
    } finally {
      setBusy(null);
    }
  }

  /** Off the list, and the next one up in its place. */
  function removeAndMoveOn(cb: CallbackRow) {
    const i = shown.findIndex((r) => r.id === cb.id);
    const next = shown[i + 1] ?? shown[i - 1] ?? null;
    setRows((all) => all.filter((r) => r.id !== cb.id));
    // Its note went with it.
    forget(cb.id);
    setSelectedId(next?.id ?? null);
    setSheetOpen(false);
  }

  async function done(cb: CallbackRow, outcome: DoneOutcome) {
    const saved = await patch(cb, { action: "done", outcome, note: noteFor(cb.id).trim() || undefined }, outcome);
    if (!saved) return;
    removeAndMoveOn(cb);
    setTodoCount((n) => (n === null ? n : Math.max(0, n - 1)));
    const completedAt = saved.callback?.completedAt;
    notify(
      t("callbacks.markedAs", { name: displayName(cb, t), outcome: outcomeLabel(t, outcome, "completed") }),
      "success",
      completedAt ? { label: t("callbacks.undo"), onClick: () => void undoFromToast(cb, completedAt) } : undefined
    );
  }

  /**
   * A mis-tap, put back on the list: only while it is still as it was left
   * (the API answers 409 when a colleague has recorded something since).
   */
  async function undoFromToast(cb: CallbackRow, completedAt: string) {
    const res = await apiFetch("/api/callbacks", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: cb.id, action: "undo", ifCompletedAt: completedAt }),
    }).catch(() => null);
    if (!res?.ok) {
      notify(res?.status === 409 ? t("callbacks.undoChanged") : t("callbacks.undoFailed"));
      return;
    }
    callbacksChanged();
    setTodoCount((n) => (n === null ? n : n + 1));
    // Back in its place, open, on the list it left.
    if (viewRef.current === "todo") {
      openId.current = cb.id;
      setSelectedId(cb.id);
    }
    void load(viewRef.current, true);
  }

  async function noAnswer(cb: CallbackRow) {
    if (!(await patch(cb, { action: "no_answer", note: noteFor(cb.id).trim() || undefined }, "no_answer"))) return;
    const at = new Date().toISOString();
    setRows((all) => all.map((r) => (r.id === cb.id ? { ...r, attempts: r.attempts + 1, lastAttemptAt: at } : r)));
    forget(cb.id);
    setSheetOpen(false);
    notify(t("callbacks.triedNoted", { name: displayName(cb, t) }), "success");
  }

  async function undo(cb: CallbackRow) {
    if (!(await patch(cb, { action: "undo" }, "undo"))) return;
    removeAndMoveOn(cb);
    setTodoCount((n) => (n === null ? n : n + 1));
  }

  const n = todoCount ?? 0;
  const subtitle =
    view === "done"
      ? t("callbacks.subtitleDone")
      : n === 0
        ? t("callbacks.subtitleNone")
        : n === 1
          ? t("callbacks.subtitleOne")
          : t("callbacks.subtitleMany", { n });

  const detail = (onClose?: () => void) =>
    selected && (
      <CallbackDetail
        key={selected.id}
        cb={selected}
        timeZone={timeZone}
        busy={busy}
        note={noteFor(selected.id)}
        onNote={(v) => setNotes((all) => ({ ...all, [selected.id]: v }))}
        onDone={(o) => void done(selected, o)}
        onNoAnswer={() => void noAnswer(selected)}
        onUndo={() => void undo(selected)}
        onClose={onClose}
      />
    );

  return (
    <div className="flex h-full overflow-hidden">
      <section aria-label={t("callbacks.title")} className="flex w-full min-w-0 flex-col border-r border-border lg:w-[24rem] lg:shrink-0 xl:w-[28rem] 2xl:w-[31rem]">
        <div className="shrink-0 px-4 pb-3 pt-5 md:px-5">
          <h1 className="font-heading text-[1.65rem] font-semibold leading-tight tracking-tight [word-spacing:0.08em]">{t("callbacks.title")}</h1>
          {/* Nothing said about who is waiting until the list has answered. */}
          <p className="mt-0.5 min-h-5 text-sm text-muted-foreground">{failed || (loading && todoCount === null) ? "" : subtitle}</p>
          <div className="-mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 pb-0.5 md:mx-0 md:flex-wrap md:px-0">
            {/* One or the other: read out as "1 of 2". */}
            <div
              role="radiogroup"
              aria-label={t("callbacks.show")}
              className="flex shrink-0 gap-1.5"
              // Arrows move between the two, as radios do; Tab stops on the chosen one.
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return;
                e.preventDefault();
                const next: View = view === "todo" ? "done" : "todo";
                switchView(next);
                e.currentTarget.querySelector<HTMLElement>(`[data-view="${next}"]`)?.focus();
              }}
            >
              {(["todo", "done"] as const).map((v) => (
                <Chip
                  key={v}
                  radio
                  view={v}
                  on={view === v}
                  onClick={() => switchView(v)}
                >
                  {t(`callbacks.tab.${v}`)}
                  {v === "todo" && todoCount !== null && <span className="ml-1 font-medium tabular-nums opacity-70">{todoCount}</span>}
                </Chip>
              ))}
            </div>
            {/* Who it is for: a stylist can see just theirs; again to see everyone's. */}
            {people.length > 0 && <span className="mx-0.5 w-px shrink-0 self-stretch bg-border" aria-hidden="true" />}
            {people.map((p) => (
              <Chip key={p} on={forWho === p} onClick={() => setForWho(forWho === p ? ALL : p)}>
                {t("callbacks.for", { name: p })}
              </Chip>
            ))}
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-6 md:px-5">
          {failed ? (
            <EmptyState
              icon={CalendarClock}
              title={t("callbacks.loadFailed")}
              hint={t("callbacks.loadFailedHint")}
              action={
                <Button variant="outline" className="phone:h-11" onClick={() => void load(view)}>
                  <RotateCw aria-hidden="true" />
                  {t("callbacks.tryAgain")}
                </Button>
              }
            />
          ) : loading ? (
            <div className="flex flex-col gap-2.5" role="status">
              <span className="sr-only">{t("callbacks.loading")}</span>
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[104px] animate-pulse rounded-2xl bg-muted" aria-hidden="true" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <EmptyState
              icon={CalendarClock}
              title={view === "todo" ? t("callbacks.emptyTodo") : t("callbacks.emptyDone")}
              hint={view === "todo" ? t("callbacks.emptyTodoHint") : t("callbacks.emptyDoneHint")}
            />
          ) : (
            <ul className="flex flex-col gap-2.5">
              {shown.map((cb) => (
                <li key={cb.id}>
                  <CallbackCard cb={cb} selected={selected?.id === cb.id} onPick={() => pick(cb.id)} now={now} timeZone={timeZone} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Beside the list on a wide screen. */}
      <section aria-label={selected ? displayName(selected, t) : undefined} className="hidden min-w-0 flex-1 flex-col bg-card lg:flex">
        {onePane ? null : selected ? (
          detail()
        ) : (
          // Only when there is someone to pick.
          !loading && !failed && shown.length > 0 && <p className="m-auto text-sm text-muted-foreground">{t("callbacks.pickOne")}</p>
        )}
      </section>

      {/* A sheet over the list on a phone or an upright tablet (focus moves
          in and stays, Esc and a tap outside close it). */}
      <Sheet open={onePane && sheetOpen && Boolean(selected)} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="gap-0 rounded-t-3xl data-[side=bottom]:h-[calc(100dvh-2.5rem)] bg-card p-0 pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <SheetTitle className="sr-only">{selected ? displayName(selected, t) : t("callbacks.title")}</SheetTitle>
          <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-tea-green-700" aria-hidden="true" />
          {detail(() => setSheetOpen(false))}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function Chip({
  on,
  onClick,
  radio,
  view,
  children,
}: {
  on: boolean;
  onClick: () => void;
  radio?: boolean;
  view?: View;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      data-view={view}
      tabIndex={radio && !on ? -1 : undefined}
      role={radio ? "radio" : undefined}
      aria-checked={radio ? on : undefined}
      aria-pressed={radio ? undefined : on}
      onClick={onClick}
      className={cn(
        "h-8 shrink-0 rounded-full border px-3 text-[13px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 phone:h-11 phone:px-4",
        on ? "border-foreground bg-foreground text-background" : "border-tea-green-700 bg-card hover:bg-tea-green-900"
      )}
    >
      {children}
    </button>
  );
}
