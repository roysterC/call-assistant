"use client";

/**
 * Reviews: what clients have said about the salon on its website
 * (src/lib/reviews.ts), newest first, and the salon's replies.
 *
 * A review is up the moment it is left: nobody approves it, and the salon
 * can't change or hide one. What it can do is reply (shown under the review
 * on the page) and, for one that breaks the rules, report it to Kikai, who
 * decides. Everyone at the salon can read them; the owner replies and
 * reports.
 */

import { useCallback, useEffect, useState } from "react";
import { Check, Flag, Star as StarIcon } from "lucide-react";
import { apiFetch } from "@/lib/api-fetch";
import { useT } from "@/components/providers/language-provider";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { useMe } from "@/components/providers/me-provider";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadError } from "@/components/ui/load-error";
import { FilterChip } from "@/components/ui/filter-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { DATE_FNS_LOCALE } from "@/lib/i18n";
import { formatDistanceToNowStrict } from "date-fns";
import { cn } from "@/lib/utils";

const REPLY_MAX = 600;

interface Review {
  id: string;
  rating: number;
  text: string;
  name: string;
  fullName: string;
  email: string;
  at: string;
  visit: { service: string | null; with: string | null } | null;
  reply: string | null;
  repliedAt: string | null;
  repliedBy: string | null;
  reportedAt: string | null;
  reportReason: string | null;
  hidden: boolean;
}

function Stars({ n, label }: { n: number; label: string }) {
  return (
    <span role="img" aria-label={label} className="inline-flex gap-0.5 text-foreground">
      {[1, 2, 3, 4, 5].map((i) => (
        <StarIcon key={i} className={cn("size-4", i <= n ? "fill-current" : "opacity-35")} strokeWidth={1.8} aria-hidden="true" />
      ))}
    </span>
  );
}

export default function ReviewsPage() {
  const { t, lang } = useT();
  const { notify } = useDialogs();
  const me = useMe();
  const canAnswer = me?.role === "admin" || me?.role === "superAdmin";
  const [rows, setRows] = useState<Review[] | null>(null);
  const [summary, setSummary] = useState<{ count: number; average: number | null }>({ count: 0, average: null });
  const [failed, setFailed] = useState(false);
  const [retried, setRetried] = useState(false);
  const [onlyUnanswered, setOnlyUnanswered] = useState(false);
  // The review being answered or reported, and what is typed.
  const [editing, setEditing] = useState<{ id: string; kind: "reply" | "report"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const res = await apiFetch("/api/reviews");
      if (!res.ok) throw new Error();
      const body = (await res.json()) as { reviews: Review[]; count: number; average: number | null };
      setRows(body.reviews);
      setSummary({ count: body.count, average: body.average });
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!editing || busy) return;
    setBusy(true);
    try {
      const res = await apiFetch("/api/reviews", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: editing.id, [editing.kind]: editing.text }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        notify(body.error ?? t("reviews.saveFailed"));
        return;
      }
      const now = new Date().toISOString();
      setRows((list) =>
        (list ?? []).map((r) =>
          r.id !== editing.id
            ? r
            : editing.kind === "reply"
              ? { ...r, reply: editing.text.trim() || null, repliedAt: editing.text.trim() ? now : null }
              : { ...r, reportedAt: now, reportReason: editing.text.trim() }
        )
      );
      notify(editing.kind === "reply" ? (editing.text.trim() ? t("reviews.replied") : t("reviews.replyRemoved")) : t("reviews.reported"), "success");
      setEditing(null);
    } catch {
      notify(t("reviews.saveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const shown = (rows ?? []).filter((r) => !onlyUnanswered || !r.reply);
  const unanswered = (rows ?? []).filter((r) => !r.reply && !r.hidden).length;

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-3xl px-4 pb-16 pt-5 md:px-6">
        <h1 className="font-heading text-[1.65rem] font-semibold leading-tight tracking-tight">{t("reviews.title")}</h1>
        <p className="mt-0.5 min-h-5 text-sm text-muted-foreground tabular-nums">
          {rows === null
            ? ""
            : summary.count === 0
              ? t("reviews.subtitleNone")
              : t("reviews.subtitle", { average: summary.average?.toFixed(1) ?? "", n: summary.count })}
        </p>

        {rows && rows.length > 0 && (
          <div className="mt-3 flex gap-1.5">
            <FilterChip on={!onlyUnanswered} onClick={() => setOnlyUnanswered(false)}>
              {t("reviews.all")}
            </FilterChip>
            <FilterChip on={onlyUnanswered} onClick={() => setOnlyUnanswered(true)}>
              {t("reviews.noReply")}
              <span className="font-medium tabular-nums opacity-70">{unanswered}</span>
            </FilterChip>
          </div>
        )}

        <div className="mt-4">
          {failed ? (
            <LoadError
              icon={StarIcon}
              title={t("reviews.loadFailed")}
              retried={retried}
              onRetry={() => {
                setRetried(true);
                void load();
              }}
            />
          ) : rows === null ? (
            <div className="flex flex-col gap-3" role="status">
              <span className="sr-only">{t("reviews.loading")}</span>
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-36 rounded-2xl" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <EmptyState
              icon={StarIcon}
              title={onlyUnanswered ? t("reviews.allAnswered") : t("reviews.emptyTitle")}
              hint={onlyUnanswered ? undefined : t("reviews.emptyHint")}
            />
          ) : (
            <ul className="flex flex-col gap-3">
              {shown.map((r) => {
                const open = editing?.id === r.id ? editing : null;
                const visit = r.visit ? [r.visit.service, r.visit.with ? t("reviews.with", { name: r.visit.with }) : null].filter(Boolean).join(" ") : null;
                return (
                  <li key={r.id} className={cn("rounded-2xl border bg-card p-4 md:p-5", r.hidden && "opacity-60")}>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Stars n={r.rating} label={t("reviews.stars", { n: r.rating })} />
                      <span className="text-sm font-semibold">{r.fullName}</span>
                      <span className="text-xs text-muted-foreground">
                        {formatDistanceToNowStrict(new Date(r.at), { addSuffix: true, locale: DATE_FNS_LOCALE[lang] })}
                      </span>
                      {r.hidden && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold text-muted-foreground">{t("reviews.removed")}</span>}
                    </div>
                    {r.visit && (
                      <p className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                        <Check className="size-3.5" strokeWidth={2.6} aria-hidden="true" />
                        {t("reviews.visited")}
                        {visit ? ` · ${visit}` : ""}
                      </p>
                    )}
                    <p className="mt-2 whitespace-pre-line text-[0.95rem] leading-relaxed [overflow-wrap:anywhere]">{r.text}</p>

                    {r.reply && open?.kind !== "reply" && (
                      <div className="mt-3 rounded-xl bg-muted px-3.5 py-3 text-sm leading-relaxed">
                        <span className="block text-xs font-semibold text-muted-foreground">
                          {t("reviews.yourReply")}
                          {r.repliedBy ? ` · ${r.repliedBy}` : ""}
                        </span>
                        <span className="whitespace-pre-line">{r.reply}</span>
                      </div>
                    )}
                    {r.reportedAt && (
                      <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-light-bronze-200">
                        <Flag className="size-3.5" aria-hidden="true" />
                        {t("reviews.reportedNote")}
                      </p>
                    )}

                    {open && (
                      <div className="mt-3 space-y-2">
                        <label className="block space-y-1.5">
                          <span className="text-xs font-medium text-muted-foreground">
                            {open.kind === "reply" ? t("reviews.replyLabel") : t("reviews.reportLabel")}
                          </span>
                          <Textarea
                            autoFocus
                            value={open.text}
                            maxLength={open.kind === "reply" ? REPLY_MAX : 500}
                            rows={3}
                            onChange={(e) => setEditing({ ...open, text: e.target.value })}
                          />
                        </label>
                        {open.kind === "report" && <p className="text-xs text-muted-foreground">{t("reviews.reportHint")}</p>}
                        <div className="flex flex-wrap gap-2">
                          <Button
                            onClick={() => void save()}
                            disabled={busy || (open.kind === "report" && !open.text.trim()) || (open.kind === "reply" && !open.text.trim() && !r.reply)}
                            variant={open.kind === "report" ? "destructive" : "default"}
                            className="min-h-11 md:min-h-9"
                          >
                            {open.kind === "reply" ? (open.text.trim() || !r.reply ? t("reviews.postReply") : t("reviews.removeReply")) : t("reviews.sendReport")}
                          </Button>
                          <Button variant="ghost" onClick={() => setEditing(null)} disabled={busy} className="min-h-11 md:min-h-9">
                            {t("reviews.cancel")}
                          </Button>
                        </div>
                      </div>
                    )}

                    {canAnswer && !open && !r.hidden && (
                      <div className="-mb-1 mt-2 flex flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          className="min-h-11 px-3 font-semibold text-primary md:min-h-9"
                          onClick={() => setEditing({ id: r.id, kind: "reply", text: r.reply ?? "" })}
                        >
                          {r.reply ? t("reviews.editReply") : t("reviews.reply")}
                        </Button>
                        {!r.reportedAt && (
                          <Button
                            variant="ghost"
                            className="min-h-11 px-3 text-muted-foreground md:min-h-9"
                            onClick={() => setEditing({ id: r.id, kind: "report", text: "" })}
                          >
                            {t("reviews.report")}
                          </Button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
