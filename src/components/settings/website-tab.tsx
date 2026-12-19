"use client";

/**
 * Settings › Website: what makes the salon's page its own (src/lib/photos,
 * shown by src/lib/online-booking). The owner's alone (settings-tabs.ts).
 *
 * - Cover photo: the big one at the top. Replacing it stores the new one
 *   before the old one goes.
 * - Photos of their work: the "Our work" gallery, in order, each tagged with
 *   a menu group if they like. Dragged into order on a laptop; on a phone, or
 *   from the keyboard, a photo is tapped and moved with buttons.
 * - Their team: a photo and a short bio each.
 * - Each treatment's details, opened under "Details" on the page.
 *
 * Photos save as they upload, through /api/settings/photos. Bios and details
 * are part of the team list and the menu, so they save with the rest of
 * Settings, on the save bar.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, ExternalLink, GripVertical, ImagePlus, Trash2, TriangleAlert } from "lucide-react";
import { SettingsSection } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { useT } from "@/components/providers/language-provider";
import { apiFetch, toLogin, withAsOrg } from "@/lib/api-fetch";
import { BIO_MAX, type Stylist } from "@/lib/salon-config";
import { DETAILS_MAX, type SalonMenu } from "@/lib/price-menu";
import { formatPence } from "@/lib/plan";
import { cn } from "@/lib/utils";

/** A photo as /api/settings/photos gives it (ShownPhoto, src/lib/photos). */
export interface SitePhoto {
  id: string;
  kind: "cover" | "work" | "team";
  technicianId: string | null;
  serviceGroup: string | null;
  alt: string | null;
  width: number;
  height: number;
  src: string;
  srcSet: string;
}

interface Photos {
  ready: boolean;
  maxWork: number;
  cover: SitePhoto | null;
  work: SitePhoto[];
  team: Record<string, SitePhoto>;
}

/** An upload under way, or one that failed and says why. */
interface Upload {
  key: string;
  kind: SitePhoto["kind"];
  technicianId?: string;
  name: string;
  progress: number;
  error?: string;
}

const MAX_BYTES = 20 * 1024 * 1024;
/** What a phone's photo picker offers: iPhones send their HEIC photos as JPEG for this. */
const ACCEPT = "image/jpeg,image/png,image/webp";

/**
 * Send one photo, with progress (fetch has none for uploads). Resolves to the
 * stored photo, or rejects with the server's own words for what went wrong.
 */
function sendPhoto(file: File, fields: Record<string, string>, onProgress: (p: number) => void): Promise<SitePhoto> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append("file", file);
    for (const [k, v] of Object.entries(fields)) form.append(k, v);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", withAsOrg("/api/settings/photos"));
    xhr.responseType = "json";
    xhr.upload.onprogress = (e) => {
      // The last tenth is the server making the sizes: held at 90% until it answers.
      if (e.lengthComputable) onProgress(Math.min(0.9, (e.loaded / e.total) * 0.9));
    };
    xhr.onload = () => {
      if (xhr.status === 401) {
        // Signed out: to login and back, as every other request does (the
        // page's leave guard still asks about unsaved bios and details).
        toLogin();
        reject(new Error(""));
        return;
      }
      const body = xhr.response as (SitePhoto & { error?: string }) | null;
      if (xhr.status >= 200 && xhr.status < 300 && body?.id) resolve(body);
      else reject(new Error(body?.error || ""));
    };
    xhr.onerror = () => reject(new Error(""));
    xhr.send(form);
  });
}

export function WebsiteTab({
  teamMembers,
  onTeamChange,
  menu,
  onMenuChange,
  siteUrl,
}: {
  teamMembers: Stylist[];
  onTeamChange: (team: Stylist[]) => void;
  menu: SalonMenu;
  onMenuChange: (menu: SalonMenu) => void;
  /** The salon's public page, when it has an address. */
  siteUrl: string | null;
}) {
  const { t } = useT();
  const { confirm, notify } = useDialogs();
  const [photos, setPhotos] = useState<Photos | null>(null);
  const [failed, setFailed] = useState(false);
  const [uploads, setUploads] = useState<Upload[]>([]);

  useEffect(() => {
    let live = true;
    apiFetch("/api/settings/photos")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d: Photos) => live && setPhotos(d))
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, []);

  const patchUpload = (key: string, patch: Partial<Upload>) =>
    setUploads((list) => list.map((u) => (u.key === key ? { ...u, ...patch } : u)));
  const dropUpload = (key: string) => setUploads((list) => list.filter((u) => u.key !== key));

  /** Upload files one after another, each placed as it lands. */
  const upload = useCallback(
    async (files: File[], kind: SitePhoto["kind"], technicianId?: string) => {
      const queued = files.map((file) => ({
        file,
        up: { key: crypto.randomUUID(), kind, technicianId, name: file.name, progress: 0 } as Upload,
      }));
      setUploads((list) => [...list, ...queued.map((q) => q.up)]);
      for (const { file, up } of queued) {
        if (file.size > MAX_BYTES) {
          patchUpload(up.key, { error: t("website.work.tooBig") });
          continue;
        }
        try {
          const photo = await sendPhoto(file, { kind, ...(technicianId ? { technicianId } : {}) }, (progress) =>
            patchUpload(up.key, { progress })
          );
          setPhotos((p) => {
            if (!p) return p;
            if (kind === "cover") return { ...p, cover: photo };
            if (kind === "team" && technicianId) return { ...p, team: { ...p.team, [technicianId]: photo } };
            return { ...p, work: [...p.work, photo] };
          });
          dropUpload(up.key);
        } catch (e) {
          patchUpload(up.key, { error: (e as Error).message || t("website.work.saveFailed") });
        }
      }
    },
    [t]
  );

  const remove = async (photo: SitePhoto) => {
    const res = await apiFetch(`/api/settings/photos/${photo.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      notify(t("website.work.saveFailed"));
      return false;
    }
    setPhotos((p) => {
      if (!p) return p;
      if (photo.kind === "cover") return { ...p, cover: null };
      if (photo.kind === "team") {
        const team = { ...p.team };
        if (photo.technicianId) delete team[photo.technicianId];
        return { ...p, team };
      }
      return { ...p, work: p.work.filter((w) => w.id !== photo.id) };
    });
    return true;
  };

  const ready = photos?.ready ?? false;

  return (
    <div className="space-y-5">
      {siteUrl && (
        <div className="flex justify-end">
          <a
            href={siteUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {t("website.view")}
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        </div>
      )}

      {failed && <Notice>{t("website.loadFailed")}</Notice>}
      {photos && !ready && <Notice>{t("website.notReady")}</Notice>}

      <CoverSection
        photos={photos}
        uploads={uploads.filter((u) => u.kind === "cover")}
        onUpload={(f) => upload(f, "cover")}
        onDismiss={dropUpload}
        onRemove={async (p) => {
          const ok = await confirm({
            title: t("website.cover.removeTitle"),
            body: t("website.cover.removeBody"),
            confirmLabel: t("website.cover.remove"),
            destructive: true,
          });
          if (ok) await remove(p);
        }}
      />

      <WorkSection
        photos={photos}
        setPhotos={setPhotos}
        groups={menu.treatments.filter((g) => g.kinds.length > 0).map((g) => g.name)}
        uploads={uploads.filter((u) => u.kind === "work")}
        onUpload={(f) => upload(f, "work")}
        onDismiss={dropUpload}
        onRemove={async (p) => {
          const ok = await confirm({
            title: t("website.work.removeTitle"),
            body: t("website.work.removeBody"),
            confirmLabel: t("website.work.remove"),
            destructive: true,
          });
          return ok ? remove(p) : false;
        }}
      />

      <TeamSection
        team={teamMembers}
        onChange={onTeamChange}
        photos={photos}
        uploads={uploads.filter((u) => u.kind === "team")}
        onUpload={(f, id) => upload(f, "team", id)}
        onDismiss={dropUpload}
        onRemove={async (p) => {
          const ok = await confirm({
            title: t("website.team.removeTitle"),
            body: t("website.team.removeBody"),
            confirmLabel: t("website.team.removePhoto"),
            destructive: true,
          });
          return ok ? remove(p) : false;
        }}
      />

      <DetailsSection menu={menu} onChange={onMenuChange} />
    </div>
  );
}

function Notice({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="flex items-start gap-2.5 rounded-xl bg-papaya-whip-800 px-4 py-3 text-sm ring-1 ring-papaya-whip-400">
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-papaya-whip-200" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

/** A hidden file input and the function that opens it. */
function usePicker(onPick: (files: File[]) => void, multiple = false) {
  const ref = useRef<HTMLInputElement>(null);
  const input = (
    <input
      ref={ref}
      type="file"
      accept={ACCEPT}
      multiple={multiple}
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        const files = Array.from(e.target.files ?? []);
        e.target.value = "";
        if (files.length) onPick(files);
      }}
    />
  );
  return { input, open: () => ref.current?.click() };
}

function Progress({ value, label }: { value: number; label: string }) {
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
      className="block h-1.5 w-full overflow-hidden rounded-full bg-card/80"
    >
      <span className="block h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.max(6, value * 100)}%` }} />
    </span>
  );
}

/** What went wrong with an upload, where the photo would have been. */
function UploadError({ upload, onDismiss, className }: { upload: Upload; onDismiss: () => void; className?: string }) {
  const { t } = useT();
  return (
    <div role="alert" className={cn("flex flex-col justify-center gap-1.5 rounded-xl bg-card p-3 text-xs ring-1 ring-destructive", className)}>
      <b className="break-words font-semibold text-destructive">{t("website.work.failed", { name: upload.name })}</b>
      <span className="text-foreground">{upload.error}</span>
      <button type="button" onClick={onDismiss} className="mt-0.5 self-start font-semibold underline underline-offset-2 hover:text-primary">
        {t("website.work.dismiss")}
      </button>
    </div>
  );
}

function CoverSection({
  photos,
  uploads,
  onUpload,
  onDismiss,
  onRemove,
}: {
  photos: Photos | null;
  uploads: Upload[];
  onUpload: (files: File[]) => void;
  onDismiss: (key: string) => void;
  onRemove: (p: SitePhoto) => void;
}) {
  const { t } = useT();
  const picker = usePicker((files) => onUpload(files.slice(0, 1)));
  const cover = photos?.cover ?? null;
  const busy = uploads.find((u) => !u.error);
  const error = uploads.find((u) => u.error);
  const canAdd = Boolean(photos?.ready) && !busy;

  return (
    <SettingsSection id="cover" title={t("website.cover.title")} description={t("website.cover.description")}>
      {picker.input}
      <div className="grid items-center gap-5 md:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
        <div className="relative aspect-[4/3] overflow-hidden rounded-2xl bg-muted">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={cover.src}
              srcSet={cover.srcSet}
              sizes="(min-width: 768px) 360px, 100vw"
              alt={t("website.cover.alt")}
              className={cn("size-full object-cover", busy && "opacity-50")}
            />
          ) : (
            <button
              type="button"
              disabled={!canAdd}
              onClick={picker.open}
              className="flex size-full flex-col items-center justify-center gap-2 rounded-2xl border-[1.5px] border-dashed border-tea-green-500 bg-background font-medium text-primary transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
            >
              <ImagePlus className="size-6" aria-hidden="true" />
              {t("website.cover.add")}
            </button>
          )}
          {busy && (
            <div className="absolute inset-x-3 bottom-3">
              <Progress value={busy.progress} label={t("website.work.uploading", { name: busy.name })} />
            </div>
          )}
        </div>
        <div className="flex flex-col items-start gap-2.5">
          {error && <UploadError upload={error} onDismiss={() => onDismiss(error.key)} className="w-full" />}
          {cover && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="lg" className="min-h-11 rounded-xl px-3.5 md:min-h-9" disabled={!canAdd} onClick={picker.open}>
                {t("website.cover.replace")}
              </Button>
              <Button
                variant="ghost"
                size="lg"
                className="min-h-11 rounded-xl px-3.5 text-destructive hover:text-destructive md:min-h-9"
                disabled={Boolean(busy)}
                onClick={() => onRemove(cover)}
              >
                {t("website.cover.remove")}
              </Button>
            </div>
          )}
          <p className="text-muted-foreground">{t("website.cover.none")}</p>
        </div>
      </div>
    </SettingsSection>
  );
}

function WorkSection({
  photos,
  setPhotos,
  groups,
  uploads,
  onUpload,
  onDismiss,
  onRemove,
}: {
  photos: Photos | null;
  setPhotos: React.Dispatch<React.SetStateAction<Photos | null>>;
  groups: string[];
  uploads: Upload[];
  onUpload: (files: File[]) => void;
  onDismiss: (key: string) => void;
  onRemove: (p: SitePhoto) => Promise<boolean>;
}) {
  const { t } = useT();
  const { notify } = useDialogs();
  const work = useMemo(() => photos?.work ?? [], [photos]);
  const max = photos?.maxWork ?? 24;
  const pending = uploads.filter((u) => !u.error).length;
  const room = max - work.length - pending;
  const picker = usePicker((files) => onUpload(files.slice(0, Math.max(0, room))), true);
  const [selected, setSelected] = useState<string | null>(null);
  const picked = work.find((w) => w.id === selected) ?? null;
  // The panel opens below the whole grid: on a phone with a long gallery,
  // off screen. It is brought into view and focus goes into it; closing it
  // puts focus back on the photo.
  const panel = useRef<HTMLDivElement>(null);
  const tiles = useRef(new Map<string, HTMLButtonElement>());
  const open = (id: string | null) => {
    const was = selected;
    setSelected(id);
    if (id) {
      requestAnimationFrame(() => {
        panel.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
        panel.current?.focus({ preventScroll: true });
      });
    } else if (was) requestAnimationFrame(() => tiles.current.get(was)?.focus());
  };
  const pickedAt = picked ? work.indexOf(picked) : -1;

  // Dragging: the order as it is while a photo is dragged, saved on drop.
  const [dragging, setDragging] = useState<string | null>(null);
  const before = useRef<SitePhoto[] | null>(null);
  // Set when the dragged photo is let go over the grid; Escape or a drop
  // anywhere else leaves it unset, and the order goes back.
  const dropped = useRef(false);

  const saveOrder = async (next: SitePhoto[], was: SitePhoto[]) => {
    if (next.map((w) => w.id).join() === was.map((w) => w.id).join()) return;
    const res = await apiFetch("/api/settings/photos/order", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: next.map((w) => w.id) }),
    }).catch(() => null);
    if (!res?.ok) {
      // Back to the old order, keeping anything that arrived meanwhile.
      const rank = new Map(was.map((w, i) => [w.id, i]));
      setPhotos((p) =>
        p ? { ...p, work: [...p.work].sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity)) } : p,
      );
      notify(t("website.work.saveFailed"));
    }
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= work.length || from === to) return;
    const next = [...work];
    next.splice(to, 0, next.splice(from, 1)[0]);
    setPhotos((p) => (p ? { ...p, work: next } : p));
    void saveOrder(next, work);
  };
  const tag = async (photo: SitePhoto, group: string | null) => {
    const was = photo.serviceGroup;
    setPhotos((p) => (p ? { ...p, work: p.work.map((w) => (w.id === photo.id ? { ...w, serviceGroup: group } : w)) } : p));
    const res = await apiFetch(`/api/settings/photos/${photo.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ serviceGroup: group }),
    }).catch(() => null);
    if (!res?.ok) {
      setPhotos((p) => (p ? { ...p, work: p.work.map((w) => (w.id === photo.id ? { ...w, serviceGroup: was } : w)) } : p));
      notify(t("website.work.saveFailed"));
    }
  };

  // A tag naming a group since renamed or removed still shows, so it can be changed.
  // (Matched as the website matches them, ignoring case.)
  const known = (g: string) => groups.some((x) => x.toLowerCase() === g.toLowerCase());
  const stale = (w: SitePhoto) => Boolean(w.serviceGroup && !known(w.serviceGroup));
  const choices = picked?.serviceGroup && !groups.includes(picked.serviceGroup) ? [...groups, picked.serviceGroup] : groups;

  return (
    <SettingsSection
      id="work"
      title={t("website.work.title")}
      description={t("website.work.description")}
      actions={
        photos && (
          <span className="text-sm tabular-nums text-muted-foreground">{t("website.work.count", { n: work.length, max })}</span>
        )
      }
    >
      {picker.input}
      <div className="space-y-3">
        <ul
          className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 lg:grid-cols-6"
          aria-label={t("website.work.title")}
          // The whole grid takes the drop, gaps and the dragged tile included.
          onDragOver={(e) => {
            if (!dragging) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
          }}
          onDrop={(e) => {
            if (!dragging) return;
            e.preventDefault();
            dropped.current = true;
          }}
        >
          {work.map((w, i) => {
            const on = w.id === selected;
            return (
              <li
                key={w.id}
                className={cn("relative", dragging === w.id && "opacity-40")}
                onDragOver={() => {
                  if (!dragging || dragging === w.id) return;
                  const from = work.findIndex((x) => x.id === dragging);
                  const next = [...work];
                  next.splice(i, 0, next.splice(from, 1)[0]);
                  setPhotos((p) => (p ? { ...p, work: next } : p));
                }}
              >
                <button
                  type="button"
                  draggable
                  onDragStart={(e) => {
                    before.current = work;
                    dropped.current = false;
                    setDragging(w.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => {
                    setDragging(null);
                    const was = before.current;
                    before.current = null;
                    if (!was) return;
                    // Dropped outside the grid, or Escape: back as it was.
                    if (!dropped.current) setPhotos((p) => (p ? { ...p, work: was } : p));
                    else void saveOrder(work, was);
                    dropped.current = false;
                  }}
                  ref={(el) => {
                    if (el) tiles.current.set(w.id, el);
                    else tiles.current.delete(w.id);
                  }}
                  onClick={() => open(on ? null : w.id)}
                  aria-pressed={on}
                  aria-label={on ? t("website.work.selected", { n: i + 1 }) : t("website.work.photo", { n: i + 1 })}
                  className={cn(
                    "group/tile relative block aspect-square w-full cursor-pointer overflow-hidden rounded-xl bg-muted outline-none transition-shadow focus-visible:ring-3 focus-visible:ring-ring/60",
                    on && "ring-[2.5px] ring-primary ring-offset-2 ring-offset-card"
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={w.src} srcSet={w.srcSet} sizes="(min-width: 1024px) 140px, 33vw" alt="" draggable={false} className="size-full object-cover" />
                  <span
                    aria-hidden="true"
                    className="absolute left-1.5 top-1.5 hidden size-7 items-center justify-center rounded-lg bg-card/90 text-foreground opacity-0 transition-opacity group-hover/tile:opacity-100 [@media(pointer:fine)]:flex"
                  >
                    <GripVertical className="size-4" />
                  </span>
                  <span
                    className={cn(
                      "absolute bottom-1.5 left-1.5 inline-flex max-w-[calc(100%-12px)] items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold",
                      !w.serviceGroup
                        ? "bg-foreground text-background"
                        : stale(w)
                          ? "bg-papaya-whip-700 text-papaya-whip-100 ring-1 ring-papaya-whip-400"
                          : "bg-card/95 text-foreground"
                    )}
                  >
                    {stale(w) && <TriangleAlert className="size-3 shrink-0" aria-hidden="true" />}
                    <span className="truncate">{w.serviceGroup ?? t("website.work.noGroup")}</span>
                    {stale(w) && <span className="sr-only">{t("website.work.notOnMenu")}</span>}
                  </span>
                </button>
              </li>
            );
          })}

          {uploads.map((u) =>
            u.error ? (
              <li key={u.key} className="col-span-3 sm:col-span-2">
                <UploadError upload={u} onDismiss={() => onDismiss(u.key)} className="h-full min-h-28" />
              </li>
            ) : (
              <li key={u.key} className="relative flex aspect-square items-end rounded-xl bg-muted p-2.5">
                <Progress value={u.progress} label={t("website.work.uploading", { name: u.name })} />
              </li>
            )
          )}

          {photos?.ready && room > 0 && (
            <li>
              <button
                type="button"
                onClick={picker.open}
                className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-xl border-[1.5px] border-dashed border-tea-green-500 bg-background px-2 text-center font-medium text-primary transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/60"
              >
                <ImagePlus className="size-5" aria-hidden="true" />
                {t("website.work.add")}
              </button>
            </li>
          )}
        </ul>

        {photos && work.length === 0 && uploads.length === 0 && <p className="text-muted-foreground">{t("website.work.empty")}</p>}
        {photos?.ready && room <= 0 && <p className="text-muted-foreground">{t("website.work.full")}</p>}

        {/* The photo tapped: its group, its place, and removing it. */}
        {picked && (
          <div
            ref={panel}
            tabIndex={-1}
            role="group"
            aria-labelledby="work-which"
            className="space-y-3 rounded-2xl bg-background p-3.5 outline-none animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none"
            onKeyDown={(e) => {
              if (e.key === "Escape") open(null);
            }}
          >
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={picked.src} srcSet={picked.srcSet} sizes="48px" alt="" className="size-12 shrink-0 rounded-lg object-cover" />
              <p className="font-medium" id="work-which">
                {t("website.work.which")}
              </p>
            </div>
            <div role="radiogroup" aria-labelledby="work-which" className="flex flex-wrap gap-2">
              {[...choices, null].map((g) => {
                const on = (picked.serviceGroup ?? null) === g;
                return (
                  <button
                    key={g ?? "—"}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => void tag(picked, g)}
                    className={cn(
                      "min-h-11 rounded-full px-3.5 text-sm font-medium ring-1 transition-colors md:min-h-9",
                      on ? "bg-primary text-primary-foreground ring-primary" : "bg-card ring-input hover:bg-accent",
                      g === null && !on && "text-muted-foreground"
                    )}
                  >
                    {g ?? t("website.work.none")}
                    {g && !groups.includes(g) && <span className={on ? "opacity-80" : "text-papaya-whip-100"}> · {t("website.work.notOnMenu")}</span>}
                  </button>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t pt-3">
              <Button variant="outline" size="lg" className="min-h-11 rounded-xl md:min-h-9" disabled={pickedAt <= 0} onClick={() => move(pickedAt, pickedAt - 1)}>
                <ArrowLeft aria-hidden="true" />
                {t("website.work.earlier")}
              </Button>
              <Button
                variant="outline"
                size="lg"
                className="min-h-11 rounded-xl md:min-h-9"
                disabled={pickedAt < 0 || pickedAt >= work.length - 1}
                onClick={() => move(pickedAt, pickedAt + 1)}
              >
                {t("website.work.later")}
                <ArrowRight aria-hidden="true" />
              </Button>
              <Button
                variant="ghost"
                size="lg"
                className="ml-auto min-h-11 rounded-xl text-destructive hover:text-destructive md:min-h-9"
                onClick={async () => {
                  if (await onRemove(picked)) open(null);
                }}
              >
                <Trash2 aria-hidden="true" />
                {t("website.work.remove")}
              </Button>
            </div>
          </div>
        )}

        {work.length > 0 && <p className="text-xs text-muted-foreground">{t("website.work.help")}</p>}
      </div>
    </SettingsSection>
  );
}

function Counter({ n, max }: { n: number; max: number }) {
  const { t } = useT();
  return (
    <span className={cn("text-right text-xs tabular-nums", n >= max ? "font-medium text-papaya-whip-100" : "text-muted-foreground")}>
      {t("website.chars", { n, max })}
    </span>
  );
}

function TeamSection({
  team,
  onChange,
  photos,
  uploads,
  onUpload,
  onDismiss,
  onRemove,
}: {
  team: Stylist[];
  onChange: (team: Stylist[]) => void;
  photos: Photos | null;
  uploads: Upload[];
  onUpload: (files: File[], technicianId: string) => void;
  onDismiss: (key: string) => void;
  onRemove: (p: SitePhoto) => Promise<boolean>;
}) {
  const { t } = useT();
  const [target, setTarget] = useState<string | null>(null);
  const picker = usePicker((files) => target && onUpload(files.slice(0, 1), target));

  return (
    <SettingsSection id="team-site" title={t("website.team.title")} description={t("website.team.description")}>
      {picker.input}
      {team.length === 0 ? (
        <p className="text-muted-foreground">{t("website.team.empty")}</p>
      ) : (
        <ul className="divide-y">
          {team.map((m, i) => {
            const photo = m.id ? photos?.team[m.id] : undefined;
            const busy = uploads.find((u) => u.technicianId === m.id && !u.error);
            const error = uploads.find((u) => u.technicianId === m.id && u.error);
            const bio = m.bio ?? "";
            const bioId = `bio-${m.id ?? i}`;
            const canPhoto = Boolean(m.id && photos?.ready && !busy);
            return (
              <li key={m.id ?? `new-${i}`} className="grid gap-x-4 gap-y-3 py-3.5 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)] md:items-start">
                <div className="flex items-center gap-3">
                  <span className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-full bg-muted font-heading text-lg font-semibold text-primary">
                    {photo ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={photo.src}
                        srcSet={photo.srcSet}
                        sizes="56px"
                        alt={t("website.team.photoOf", { name: m.name })}
                        className={cn("size-full object-cover", busy && "opacity-50")}
                      />
                    ) : (
                      <span aria-hidden="true">{m.name.trim().charAt(0).toUpperCase()}</span>
                    )}
                    {busy && (
                      <span className="absolute inset-x-1.5 bottom-2">
                        <Progress value={busy.progress} label={t("website.work.uploading", { name: busy.name })} />
                      </span>
                    )}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{m.name}</p>
                    {m.role && <p className="truncate text-muted-foreground">{m.role}</p>}
                    {!m.id ? (
                      <p className="text-xs text-muted-foreground">{t("website.team.unsaved")}</p>
                    ) : (
                      <div className="-ml-1 flex flex-wrap gap-x-1">
                        <button
                          type="button"
                          disabled={!canPhoto}
                          onClick={() => {
                            setTarget(m.id!);
                            picker.open();
                          }}
                          className="min-h-11 rounded-md px-1 text-sm font-medium text-primary underline underline-offset-4 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50 md:min-h-8"
                        >
                          {photo ? t("website.team.changePhoto") : t("website.team.addPhoto")}
                        </button>
                        {photo && (
                          <button
                            type="button"
                            disabled={Boolean(busy)}
                            onClick={() => void onRemove(photo)}
                            className="min-h-11 rounded-md px-1 text-sm font-medium text-muted-foreground underline underline-offset-4 hover:text-destructive disabled:opacity-50 md:min-h-8"
                          >
                            {t("website.team.removePhoto")}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <label htmlFor={bioId} className="text-sm font-medium">
                    {t("website.team.about", { name: m.name.split(" ")[0] })}
                  </label>
                  <Textarea
                    id={bioId}
                    rows={2}
                    maxLength={BIO_MAX}
                    value={bio}
                    placeholder={t("website.team.placeholder")}
                    onChange={(e) => onChange(team.map((x, j) => (j === i ? { ...x, bio: e.target.value } : x)))}
                    className="min-h-[4.5rem] resize-none"
                  />
                  <Counter n={bio.length} max={BIO_MAX} />
                  {error && <UploadError upload={error} onDismiss={() => onDismiss(error.key)} />}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </SettingsSection>
  );
}

/** How many treatments show before "Show all". */
const DETAILS_SHOWN = 6;

function DetailsSection({ menu, onChange }: { menu: SalonMenu; onChange: (menu: SalonMenu) => void }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const rows = menu.treatments.flatMap((g, gi) => g.kinds.map((k, ki) => ({ group: g.name, gi, ki, kind: k })));
  const shown = all ? rows : rows.slice(0, DETAILS_SHOWN);
  const written = rows.filter((r) => r.kind.details?.trim()).length;

  const write = (gi: number, ki: number, details: string) =>
    onChange({
      ...menu,
      treatments: menu.treatments.map((g, i) =>
        i !== gi ? g : { ...g, kinds: g.kinds.map((k, j) => (j !== ki ? k : { ...k, details })) }
      ),
    });

  return (
    <SettingsSection
      id="details"
      title={t("website.details.title")}
      description={t("website.details.description")}
      actions={
        rows.length > 0 && (
          <span className="text-sm tabular-nums text-muted-foreground">{t("website.details.written", { done: written, total: rows.length })}</span>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="text-muted-foreground">{t("website.details.empty")}</p>
      ) : (
        <div className="space-y-3">
          <ul className="divide-y">
            {shown.map(({ group, gi, ki, kind }) => {
              const id = `details-${gi}-${ki}`;
              const value = kind.details ?? "";
              return (
                <li key={id} className="grid gap-x-4 gap-y-2 py-3.5 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)] md:items-start">
                  <div className="min-w-0">
                    <label htmlFor={id} className="block font-semibold">
                      {kind.name}
                    </label>
                    <p className="text-muted-foreground">
                      {group} · <span className="tabular-nums">{formatMinutes(kind.durationMinutes)}{kind.priceMinor !== null ? ` · ${formatPence(kind.priceMinor)}` : ""}</span>
                    </p>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Textarea
                      id={id}
                      rows={2}
                      maxLength={DETAILS_MAX}
                      value={value}
                      placeholder={t("website.details.placeholder")}
                      onChange={(e) => write(gi, ki, e.target.value)}
                      className="min-h-[4.5rem] resize-none"
                    />
                    <Counter n={value.length} max={DETAILS_MAX} />
                  </div>
                </li>
              );
            })}
          </ul>
          {rows.length > DETAILS_SHOWN && (
            <Button variant="outline" size="lg" className="min-h-11 w-full rounded-xl md:w-auto md:min-h-9" aria-expanded={all} onClick={() => setAll(!all)}>
              {all ? t("website.details.showFewer") : t("website.details.showAll", { n: rows.length })}
            </Button>
          )}
        </div>
      )}
    </SettingsSection>
  );
}

/** "45 min", "1 hr", "1 hr 30 min". */
function formatMinutes(m: number): string {
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r} min`;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}
