"use client";

/**
 * The salon's website photos (src/lib/photos, shown by src/lib/online-booking),
 * the owner's, apart from a team member's own photo: the parts of Settings
 * that add them.
 *
 * Each kind has one shape (src/lib/photos/shape.ts). A photo chosen opens in
 * a window to frame it (photo-framer.tsx) before it uploads, and Adjust opens
 * one already up to frame it again.
 *
 * - Banner (Settings › Website & booking): across the top of the page, 3:1. Stored as the "cover". Replacing it stores the new one before
 *   the old one goes.
 * - Photos of their work (Settings › Website & booking): the "Our work"
 *   gallery, in order, each tagged with a service category if they like.
 *   Dragged into order on a laptop; on a phone, or from the keyboard, a
 *   photo is tapped and moved with buttons.
 * - Their team (Settings › Team, in each person's edit window): a photo and a
 *   short bio each, through usePersonPhoto and BioField. The photo is also
 *   that person's picture across Kikai. Staff can add or change their own.
 *
 * What each service includes is its description, written on the price list
 * (Settings › Services). Photos save as they upload, through
 * /api/settings/photos. Bios are part of the team list, so they save with
 * the rest of Settings, on the save bar.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Crop as CropIcon, GripVertical, ImagePlus, Trash2, TriangleAlert } from "lucide-react";
import { SettingsSection } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useDialogs } from "@/components/providers/dialogs-provider";
import { useT } from "@/components/providers/language-provider";
import { apiFetch, toLogin, withAsOrg } from "@/lib/api-fetch";
import { BIO_MAX, type Stylist } from "@/lib/salon-config";
import { ME_CHANGED } from "@/components/providers/me-provider";
import { PhotoFramer } from "@/components/settings/photo-framer";
import { FACE_POSITION, PHOTO_SHAPES, type Crop } from "@/lib/photos/shape";
import { cn } from "@/lib/utils";

/** A photo as /api/settings/photos gives it (ShownPhoto, src/lib/photos). */
export interface SitePhoto {
  id: string;
  kind: "cover" | "profile" | "work" | "team";
  technicianId: string | null;
  serviceGroup: string | null;
  alt: string | null;
  width: number;
  height: number;
  src: string;
  srcSet: string;
  /** The uncut copy and the part of it that shows: given to whoever may frame it again. */
  original?: string;
  crop?: Crop | null;
}

/** A photo in the framing window: files just chosen, one after another, or one already up. */
interface Framing {
  kind: SitePhoto["kind"];
  technicianId?: string;
  files: { file: File; url: string }[];
  total: number;
  photo?: SitePhoto;
  saving?: boolean;
}

interface Photos {
  ready: boolean;
  maxWork: number;
  cover: SitePhoto | null;
  profile: SitePhoto | null;
  work: SitePhoto[];
  team: Record<string, SitePhoto>;
}

/** Changes whenever a photo the page shows does: one added, removed, framed again, moved or tagged. */
export function photosKeyOf(p: Photos): string {
  const team = Object.entries(p.team).map(([who, x]) => `${who}:${x.src}`).sort();
  return [p.cover?.src ?? "", p.profile?.src ?? "", ...p.work.map((w) => `${w.src}:${w.serviceGroup ?? ""}`), ...team].join("|");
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

const MAX_MB = 20;
const MAX_BYTES = MAX_MB * 1024 * 1024;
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

/** The salon's photos and what changes them: shared by the Website & booking tab and the Team tab. */
export interface SitePhotosStore {
  photos: Photos | null;
  setPhotos: React.Dispatch<React.SetStateAction<Photos | null>>;
  failed: boolean;
  uploads: Upload[];
  /** Files chosen: framed one after another, each uploading once it is. */
  upload: (files: File[], kind: SitePhoto["kind"], technicianId?: string) => void;
  /** Frame one already up again. */
  adjust: (photo: SitePhoto) => void;
  framing: Framing | null;
  /** The framing window's answers. */
  framed: (crop: Crop | null) => void;
  centreAll: () => void;
  stopFraming: () => void;
  remove: (photo: SitePhoto) => Promise<boolean>;
  dropUpload: (key: string) => void;
}

/** A person's photo changed: their picture across the app is read again. */
function facesChanged(kind: SitePhoto["kind"]) {
  if (kind === "team") window.dispatchEvent(new Event(ME_CHANGED));
}

/** Loads the salon's photos once, for whichever tab is open. */
export function useSitePhotos(): SitePhotosStore {
  const { t } = useT();
  const { notify } = useDialogs();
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
  const dropUpload = useCallback((key: string) => setUploads((list) => list.filter((u) => u.key !== key)), []);

  /** A photo as stored, put where it goes: a new one, or one framed again in its old one's place. */
  const place = useCallback((photo: SitePhoto) => {
    const { kind, technicianId } = photo;
    setPhotos((p) => {
      if (!p) return p;
      if (kind === "cover") return { ...p, cover: photo };
      if (kind === "profile") return { ...p, profile: photo };
      if (kind === "team") return technicianId ? { ...p, team: { ...p.team, [technicianId]: photo } } : p;
      const again = p.work.some((w) => w.id === photo.id);
      return { ...p, work: again ? p.work.map((w) => (w.id === photo.id ? photo : w)) : [...p.work, photo] };
    });
    facesChanged(kind);
  }, []);

  // Uploads go one after another, in the order they were framed, so the
  // gallery keeps that order: each waits for the one before.
  const line = useRef<Promise<void>>(Promise.resolve());
  const send = useCallback(
    (file: File, kind: SitePhoto["kind"], technicianId: string | undefined, crop: Crop | null) => {
      const up: Upload = { key: crypto.randomUUID(), kind, technicianId, name: file.name, progress: 0 };
      if (file.size > MAX_BYTES) {
        setUploads((list) => [...list, { ...up, error: t("website.work.tooBig") }]);
        return;
      }
      setUploads((list) => [...list, up]);
      line.current = line.current.then(async () => {
        try {
          const fields = { kind, ...(technicianId ? { technicianId } : {}), ...(crop ? { crop: JSON.stringify(crop) } : {}) };
          place(await sendPhoto(file, fields, (progress) => patchUpload(up.key, { progress })));
          dropUpload(up.key);
        } catch (e) {
          patchUpload(up.key, { error: (e as Error).message || t("website.work.saveFailed") });
        }
      });
    },
    [t, dropUpload, place]
  );

  const [framing, setFraming] = useState<Framing | null>(null);

  const upload = (files: File[], kind: SitePhoto["kind"], technicianId?: string) => {
    // One over the limit is not worth framing: it goes straight to saying so.
    const fits = files.filter((f) => f.size <= MAX_BYTES);
    for (const f of files) if (!fits.includes(f)) send(f, kind, technicianId, null);
    if (fits.length) {
      setFraming({ kind, technicianId, total: fits.length, files: fits.map((file) => ({ file, url: URL.createObjectURL(file) })) });
    }
  };

  const adjust = (photo: SitePhoto) => setFraming({ kind: photo.kind, technicianId: photo.technicianId ?? undefined, files: [], total: 1, photo });

  const stopFraming = () => {
    framing?.files.forEach((f) => URL.revokeObjectURL(f.url));
    setFraming(null);
  };

  /** The one in the window is framed (or, with null, can't be shown here): on with it, and to the next. */
  const framed = async (crop: Crop | null) => {
    if (!framing) return;
    if (framing.photo) {
      if (!crop) {
        setFraming(null);
        notify(t("website.loadFailed"));
        return;
      }
      setFraming({ ...framing, saving: true });
      const res = await apiFetch(`/api/settings/photos/${framing.photo.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ crop }),
      }).catch(() => null);
      const body = (await res?.json().catch(() => null)) as (SitePhoto & { error?: string }) | null;
      if (res?.ok && body?.id) {
        place(body);
        setFraming(null);
      } else {
        // Still open, as they framed it, to try again.
        setFraming({ ...framing, saving: false });
        notify(body?.error || t("website.work.saveFailed"));
      }
      return;
    }
    const [now, ...rest] = framing.files;
    URL.revokeObjectURL(now.url);
    setFraming(rest.length ? { ...framing, files: rest } : null);
    send(now.file, framing.kind, framing.technicianId, crop);
  };

  const centreAll = () => {
    if (!framing) return;
    for (const f of framing.files) send(f.file, framing.kind, framing.technicianId, null);
    stopFraming();
  };

  const remove = async (photo: SitePhoto) => {
    const res = await apiFetch(`/api/settings/photos/${photo.id}`, { method: "DELETE" }).catch(() => null);
    if (!res?.ok) {
      notify(t("website.work.saveFailed"));
      return false;
    }
    setPhotos((p) => {
      if (!p) return p;
      if (photo.kind === "cover") return { ...p, cover: null };
      if (photo.kind === "profile") return { ...p, profile: null };
      if (photo.kind === "team") {
        const team = { ...p.team };
        if (photo.technicianId) delete team[photo.technicianId];
        return { ...p, team };
      }
      return { ...p, work: p.work.filter((w) => w.id !== photo.id) };
    });
    facesChanged(photo.kind);
    return true;
  };

  return { photos, setPhotos, failed, uploads, upload, adjust, framing, framed, centreAll, stopFraming, remove, dropUpload };
}

/**
 * The framing window, for the field whose photo is in it. Inside that field,
 * not beside them all: someone's edit is itself a window, and this opens over it.
 */
function Framer({ store, kind, technicianId }: { store: SitePhotosStore; kind: SitePhoto["kind"]; technicianId?: string }) {
  const f = store.framing;
  if (!f || f.kind !== kind || f.technicianId !== technicianId) return null;
  const src = f.photo ? (f.photo.original ?? f.photo.src) : f.files[0].url;
  return (
    <PhotoFramer
      key={src}
      kind={kind}
      src={src}
      start={f.photo?.crop ?? null}
      place={f.total > 1 ? { n: f.total - f.files.length + 1, total: f.total } : null}
      rest={f.files.length}
      saving={f.saving}
      onUse={store.framed}
      onUnreadable={() => store.framed(null)}
      onCentreAll={store.centreAll}
      onCancel={store.stopFraming}
    />
  );
}

/** Loads the photos for whatever is rendered with them (a hook, for a tab only the owner gets them on). */
export function WithSitePhotos({ children }: { children: (store: SitePhotosStore) => React.ReactNode }) {
  const store = useSitePhotos();
  return <>{children(store)}</>;
}

/** Why photos can't be added right now, if they can't. */
export function PhotosNotice({ store }: { store: SitePhotosStore }) {
  const { t } = useT();
  if (store.failed) return <Notice>{t("website.loadFailed")}</Notice>;
  if (store.photos && !store.photos.ready) return <Notice>{t("website.notReady")}</Notice>;
  return null;
}

/** The banner across the top of the salon's page: a field of "How it looks". */
export function BannerField({ store }: { store: SitePhotosStore }) {
  const { t } = useT();
  const { confirm } = useDialogs();
  return (
    <CoverField
      framer={<Framer store={store} kind="cover" />}
      onAdjust={store.adjust}
      photos={store.photos}
      uploads={store.uploads.filter((u) => u.kind === "cover")}
      onUpload={(f) => store.upload(f, "cover")}
      onDismiss={store.dropUpload}
      onRemove={async (p) => {
        const ok = await confirm({
          title: t("website.cover.removeTitle"),
          body: t("website.cover.removeBody"),
          confirmLabel: t("website.cover.remove"),
          destructive: true,
        });
        if (ok) await store.remove(p);
      }}
    />
  );
}

/**
 * The salon's profile picture: the one on its socials, shown round by its
 * name at the top of the page. Without one, the salon's initials show.
 */
export function ProfileField({ store }: { store: SitePhotosStore }) {
  const { t } = useT();
  const { confirm } = useDialogs();
  const picker = usePicker((files) => store.upload(files.slice(0, 1), "profile"));
  const uploads = store.uploads.filter((u) => u.kind === "profile");
  const profile = store.photos?.profile ?? null;
  const busy = uploads.find((u) => !u.error);
  const error = uploads.find((u) => u.error);
  const canAdd = Boolean(store.photos?.ready) && !busy;

  const onRemove = async (p: SitePhoto) => {
    const ok = await confirm({
      title: t("website.profile.removeTitle"),
      body: t("website.profile.removeBody"),
      confirmLabel: t("website.profile.remove"),
      destructive: true,
    });
    if (ok) await store.remove(p);
  };

  return (
    <div id="profile-picture" className="space-y-1.5">
      {picker.input}
      <Framer store={store} kind="profile" />
      <span className="block text-xs font-medium text-muted-foreground">{t("website.profile.title")}</span>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border bg-card p-2.5">
        <div className="relative size-14 shrink-0 overflow-hidden rounded-full bg-muted">
          {profile ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={profile.src}
              srcSet={profile.srcSet}
              sizes="56px"
              alt={t("website.profile.alt")}
              className={cn("h-full w-full object-cover", busy && "opacity-50")}
            />
          ) : (
            <ImagePlus className="absolute inset-0 m-auto size-5 text-muted-foreground" aria-hidden="true" />
          )}
        </div>
        {busy ? (
          <div className="min-w-0 flex-1">
            <Progress value={busy.progress} label={t("website.work.uploading", { name: busy.name })} />
          </div>
        ) : profile ? (
          <div className="ml-auto flex flex-wrap gap-1">
            <Button variant="ghost" className="min-h-11 px-3 font-semibold text-primary md:min-h-9" disabled={!canAdd} onClick={() => store.adjust(profile)}>
              {t("website.adjust")}
            </Button>
            <Button variant="ghost" className="min-h-11 px-3 font-semibold text-primary md:min-h-9" disabled={!canAdd} onClick={picker.open}>
              {t("website.profile.change")}
            </Button>
            <Button
              variant="ghost"
              className="min-h-11 px-3 font-semibold text-destructive hover:text-destructive md:min-h-9"
              onClick={() => void onRemove(profile)}
            >
              {t("website.profile.remove")}
            </Button>
          </div>
        ) : (
          <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="text-sm text-muted-foreground">{t("website.profile.hint")}</span>
            <Button variant="ghost" className="min-h-11 px-3 font-semibold text-primary md:min-h-9" disabled={!canAdd} onClick={picker.open}>
              {t("website.profile.add")}
            </Button>
          </div>
        )}
      </div>
      <PhotoSpec kind="profile" />
      {error && <UploadError upload={error} onDismiss={() => store.dropUpload(error.key)} className="w-full" />}
    </div>
  );
}

/** "Our work": the gallery. */
export function WorkPhotosSection({
  store,
  categories,
}: {
  store: SitePhotosStore;
  /** The price list's categories that have services, in order: what a photo can be tagged with. */
  categories: string[];
}) {
  const { t } = useT();
  const { confirm } = useDialogs();
  return (
    <WorkSection
      framer={<Framer store={store} kind="work" />}
      onAdjust={store.adjust}
      photos={store.photos}
      setPhotos={store.setPhotos}
      groups={categories}
      uploads={store.uploads.filter((u) => u.kind === "work")}
      onUpload={(f) => store.upload(f, "work")}
      onDismiss={store.dropUpload}
      onRemove={async (p) => {
        const ok = await confirm({
          title: t("website.work.removeTitle"),
          body: t("website.work.removeBody"),
          confirmLabel: t("website.work.remove"),
          destructive: true,
        });
        return ok ? store.remove(p) : false;
      }}
    />
  );
}

/** The size to use for this kind of photo, and the formats it can be (ACCEPT). */
function PhotoSpec({ kind }: { kind: SitePhoto["kind"] }) {
  const { t } = useT();
  const { w, h, idealWidth } = PHOTO_SHAPES[kind];
  // As text: a pixel size is written without a thousands separator.
  return (
    <p className="text-xs text-muted-foreground">
      {t("website.spec", { w: String(idealWidth), h: String((idealWidth * h) / w), mb: MAX_MB })}
    </p>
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

/**
 * The banner as a field of "How it looks": a small picture of it with
 * Change and Remove, or a button to add one. The preview beside shows it at
 * size.
 */
function CoverField({
  framer,
  onAdjust,
  photos,
  uploads,
  onUpload,
  onDismiss,
  onRemove,
}: {
  framer: React.ReactNode;
  onAdjust: (p: SitePhoto) => void;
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
    <div id="banner" className="space-y-1.5">
      {picker.input}
      {framer}
      <span className="block text-xs font-medium text-muted-foreground">{t("website.cover.title")}</span>
      {cover || busy ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 rounded-xl border bg-card p-2.5">
          <div className="relative aspect-[3/1] w-40 shrink-0 overflow-hidden rounded-lg bg-muted phone:w-full">
            {cover && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={cover.src}
                srcSet={cover.srcSet}
                sizes="(max-width: 767px) 100vw, 160px"
                alt={t("website.cover.alt")}
                className={cn("h-full w-full object-cover", busy && "opacity-50")}
              />
            )}
          </div>
          {busy ? (
            <div className="min-w-0 flex-1">
              <Progress value={busy.progress} label={t("website.work.uploading", { name: busy.name })} />
            </div>
          ) : (
            cover && (
              <div className="ml-auto flex flex-wrap gap-1 phone:ml-0">
                <Button variant="ghost" className="min-h-11 px-3 font-semibold text-primary md:min-h-9" disabled={!canAdd} onClick={() => onAdjust(cover)}>
                  {t("website.adjust")}
                </Button>
                <Button variant="ghost" className="min-h-11 px-3 font-semibold text-primary md:min-h-9" disabled={!canAdd} onClick={picker.open}>
                  {t("website.cover.change")}
                </Button>
                <Button
                  variant="ghost"
                  className="min-h-11 px-3 font-semibold text-destructive hover:text-destructive md:min-h-9"
                  onClick={() => onRemove(cover)}
                >
                  {t("website.cover.remove")}
                </Button>
              </div>
            )
          )}
        </div>
      ) : (
        <button
          type="button"
          disabled={!canAdd}
          onClick={picker.open}
          className="flex min-h-14 w-full items-center justify-center gap-2 rounded-xl border-[1.5px] border-dashed border-tea-green-500 bg-background text-sm font-semibold text-primary transition-colors hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60"
        >
          <ImagePlus className="size-5" aria-hidden="true" />
          {t("website.cover.add")}
        </button>
      )}
      <PhotoSpec kind="cover" />
      {error && <UploadError upload={error} onDismiss={() => onDismiss(error.key)} className="w-full" />}
    </div>
  );
}

function WorkSection({
  framer,
  onAdjust,
  photos,
  setPhotos,
  groups,
  uploads,
  onUpload,
  onDismiss,
  onRemove,
}: {
  framer: React.ReactNode;
  onAdjust: (p: SitePhoto) => void;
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
      actions={
        photos && (
          <span className="text-sm tabular-nums text-muted-foreground">{t("website.work.count", { n: work.length, max })}</span>
        )
      }
    >
      {picker.input}
      {framer}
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
        <PhotoSpec kind="work" />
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
              <Button variant="outline" size="lg" className="min-h-11 rounded-xl md:min-h-9" onClick={() => onAdjust(picked)}>
                <CropIcon aria-hidden="true" />
                {t("website.adjust")}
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

/** Someone's website photo, which is also their picture in Kikai, or null. */
export function teamPhotoOf(store: SitePhotosStore | null | undefined, technicianId: string | undefined): SitePhoto | null {
  return (technicianId && store?.photos?.team[technicianId]) || null;
}

/**
 * Settings › Team, at the top of someone's edit: their photo in a circle,
 * with Add photo, or Change and Remove, under it. It is their picture across
 * Kikai (the team list, the edit's header) and on the salon's website. It
 * saves as it uploads. `fallback` is what shows without one (their initials).
 * `notes` goes under the header, full width: an upload's error, or why photos
 * can't be added yet.
 */
export function usePersonPhoto(store: SitePhotosStore, person: Stylist, fallback: React.ReactNode) {
  const { t } = useT();
  const { confirm } = useDialogs();
  const id = person.id;
  const picker = usePicker((files) => id && store.upload(files.slice(0, 1), "team", id));
  const photo = teamPhotoOf(store, id);
  const busy = store.uploads.find((u) => u.kind === "team" && u.technicianId === id && !u.error);
  const error = store.uploads.find((u) => u.kind === "team" && u.technicianId === id && u.error);
  const canPhoto = Boolean(id && store.photos?.ready && !busy);
  const first = person.name.trim().split(/\s+/)[0] || t("sty.newPerson");
  const link =
    "min-h-11 rounded-md px-1 text-[13px] font-semibold text-tea-green-200 underline underline-offset-4 hover:text-foreground disabled:cursor-not-allowed disabled:no-underline disabled:opacity-60 md:min-h-7";

  const picture = (
    <div className="flex w-24 shrink-0 flex-col items-center gap-0.5">
      {picker.input}
      {id && <Framer store={store} kind="team" technicianId={id} />}
      <div className="relative size-20 overflow-hidden rounded-full bg-muted">
        {photo ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={photo.src}
            srcSet={photo.srcSet}
            sizes="80px"
            alt={t("website.team.photoOf", { name: first })}
            className={cn("size-full object-cover", FACE_POSITION, busy && "opacity-50")}
          />
        ) : (
          fallback
        )}
        {busy && (
          <span className="absolute inset-x-3 bottom-3">
            <Progress value={busy.progress} label={t("website.work.uploading", { name: busy.name })} />
          </span>
        )}
      </div>
      <span className="flex flex-wrap justify-center gap-x-2">
        <button
          type="button"
          className={link}
          disabled={!canPhoto}
          title={!id ? t("website.team.unsaved") : undefined}
          onClick={picker.open}
        >
          {photo ? t("website.team.change") : t("website.team.addPhoto")}
        </button>
        {photo && (
          <button type="button" className={link} disabled={!canPhoto} onClick={() => store.adjust(photo)}>
            {t("website.adjust")}
          </button>
        )}
        {photo && (
          <button
            type="button"
            className={cn(link, "text-muted-foreground hover:text-destructive")}
            disabled={Boolean(busy)}
            onClick={async () => {
              const ok = await confirm({
                title: t("website.team.removeTitle"),
                body: t("website.team.removeBody"),
                confirmLabel: t("website.team.removePhoto"),
                destructive: true,
              });
              if (ok) await store.remove(photo);
            }}
          >
            {t("website.team.remove")}
          </button>
        )}
      </span>
    </div>
  );

  const notes = (
    <>
      <PhotosNotice store={store} />
      <PhotoSpec kind="team" />
      {!id && store.photos?.ready && <p className="text-xs text-muted-foreground">{t("website.team.unsaved")}</p>}
      {error && <UploadError upload={error} onDismiss={() => store.dropUpload(error.key)} />}
    </>
  );

  return { picture, notes };
}

/** Settings › Team, "On your website" in someone's edit: a line or two about them. Saves with the team. */
export function BioField({ person, onBio }: { person: Stylist; onBio: (bio: string) => void }) {
  const { t } = useT();
  const first = person.name.trim().split(/\s+/)[0] || t("sty.newPerson");
  const bio = person.bio ?? "";
  const bioId = `bio-${person.id ?? "new"}`;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={bioId} className="text-xs font-semibold text-muted-foreground">
        {t("website.team.about", { name: first })}
      </label>
      <Textarea
        id={bioId}
        rows={3}
        maxLength={BIO_MAX}
        value={bio}
        placeholder={t("website.team.placeholder", { name: first })}
        onChange={(e) => onBio(e.target.value)}
        className="min-h-[5rem] resize-none bg-card"
      />
      <Counter n={bio.length} max={BIO_MAX} />
    </div>
  );
}
