"use client";

/**
 * Framing a photo before it is used, or again later: the frame is the shape
 * that kind of photo has everywhere (src/lib/photos/shape.ts), and the photo
 * is dragged and zoomed behind it, so what is in the frame is what shows.
 *
 * Dragged with a finger or a mouse, or the arrow keys; zoomed with the
 * slider, a pinch or the wheel. It zooms no further than the photo stays
 * sharp. A team photo also has a ring: the round picture it is in Kikai.
 *
 * Only the numbers go to the server, which cuts the photo itself.
 */

import { useEffect, useRef, useState } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";
import {
  clampCrop,
  cropHeight,
  defaultCrop,
  PHOTO_SHAPES,
  tightestCrop,
  widestCrop,
  zoomCrop,
  type Crop,
  type PhotoKind,
} from "@/lib/photos/shape";
import { cn } from "@/lib/utils";

const FRAME_WIDTH: Record<PhotoKind, string> = {
  cover: "w-full",
  profile: "w-full max-w-72",
  work: "w-full max-w-80",
  team: "w-full max-w-64",
};

export function PhotoFramer({
  kind,
  src,
  start,
  place,
  rest,
  saving = false,
  onUse,
  onCentreAll,
  onCancel,
  onUnreadable,
}: {
  kind: PhotoKind;
  src: string;
  /** How it is framed now; null for a photo not framed yet. */
  start: Crop | null;
  /** Which of several this is, when several were chosen. */
  place: { n: number; total: number } | null;
  /** How many are still to frame, this one included. */
  rest: number;
  saving?: boolean;
  onUse: (crop: Crop) => void;
  /** Use this and the ones after it as they are, from the middle. */
  onCentreAll: () => void;
  onCancel: () => void;
  /** The browser can't show it: the server says what is wrong with it. */
  onUnreadable: () => void;
}) {
  const { t } = useT();
  const frame = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [crop, setCrop] = useState<Crop | null>(null);
  const shape = PHOTO_SHAPES[kind];

  const widest = size ? widestCrop(kind, size.w, size.h) : 1;
  const maxZoom = size ? widest / tightestCrop(kind, size.w, size.h) : 1;
  const zoom = crop ? widest / crop.w : 1;
  const canZoom = maxZoom > 1.01;

  const change = (next: (c: Crop, s: { w: number; h: number }) => Crop) => {
    if (size && !saving) setCrop((c) => (c ? next(c, size) : c));
  };
  const zoomTo = (z: number) => change((c, s) => zoomCrop(kind, s.w, s.h, c, widestCrop(kind, s.w, s.h) / z));
  const moveBy = (dx: number, dy: number) =>
    change((c, s) => clampCrop(kind, s.w, s.h, { ...c, x: c.x - dx * c.w, y: c.y - dy * cropHeight(kind, s.w, s.h, c.w) }));

  // Fingers or the mouse on the frame: one drags, two pinch.
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const onPointerMove = (e: React.PointerEvent) => {
    const was = touches.current.get(e.pointerId);
    const box = frame.current?.getBoundingClientRect();
    if (!was || !box) return;
    const now = { x: e.clientX, y: e.clientY };
    const others = [...touches.current.entries()].filter(([id]) => id !== e.pointerId).map(([, p]) => p);
    touches.current.set(e.pointerId, now);
    if (others.length === 0) moveBy((now.x - was.x) / box.width, (now.y - was.y) / box.height);
    else if (others.length === 1) {
      const apart = (p: { x: number; y: number }) => Math.max(1, Math.hypot(p.x - others[0].x, p.y - others[0].y));
      const by = apart(now) / apart(was);
      change((c, s) => zoomCrop(kind, s.w, s.h, c, c.w / by));
    }
  };
  const letGo = (e: React.PointerEvent) => touches.current.delete(e.pointerId);

  // The wheel, listened to directly: React's own can't stop the page scrolling.
  const ready = size !== null;
  useEffect(() => {
    const el = frame.current;
    if (!el || !size || saving) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setCrop((c) => (c ? zoomCrop(kind, size.w, size.h, c, c.w * Math.exp(e.deltaY * 0.0015)) : c));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [size, kind, saving]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    if (by[e.key]) moveBy(...by[e.key]);
    else if (e.key === "+" || e.key === "=") zoomTo(zoom * 1.1);
    else if (e.key === "-") zoomTo(zoom / 1.1);
    else return;
    e.preventDefault();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onCancel()}>
      <DialogContent dimNested className={cn("gap-4", kind === "cover" ? "sm:max-w-[46rem]" : "sm:max-w-md")}>
        <div className="flex flex-col gap-1.5 pr-8">
          <DialogTitle>
            {t(`website.frame.title.${kind}` as MessageKey)}
            {place && <span className="ml-2 text-sm font-normal text-muted-foreground tabular-nums">{t("website.frame.place", place)}</span>}
          </DialogTitle>
          <DialogDescription>{t(`website.frame.hint.${kind}` as MessageKey)}</DialogDescription>
        </div>

        <div
          ref={frame}
          role="group"
          tabIndex={0}
          aria-label={t("website.frame.move")}
          aria-busy={!ready || saving}
          onKeyDown={onKeyDown}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          }}
          onPointerMove={onPointerMove}
          onPointerUp={letGo}
          onPointerCancel={letGo}
          className={cn(
            "relative mx-auto cursor-grab touch-none select-none overflow-hidden rounded-xl bg-muted outline-none ring-1 ring-border active:cursor-grabbing focus-visible:ring-3 focus-visible:ring-ring/60",
            FRAME_WIDTH[kind],
            saving && "opacity-60"
          )}
          style={{ aspectRatio: `${shape.w} / ${shape.h}` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt=""
            draggable={false}
            onError={onUnreadable}
            onLoad={(e) => {
              const s = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
              if (!s.w || !s.h) return onUnreadable();
              setSize(s);
              setCrop(start ? clampCrop(kind, s.w, s.h, start) : defaultCrop(kind, s.w, s.h));
            }}
            className={cn("pointer-events-none absolute max-w-none", !crop && "opacity-0")}
            style={
              crop && size
                ? {
                    width: `${100 / crop.w}%`,
                    height: `${100 / cropHeight(kind, size.w, size.h, crop.w)}%`,
                    left: `${(-crop.x / crop.w) * 100}%`,
                    top: `${(-crop.y / cropHeight(kind, size.w, size.h, crop.w)) * 100}%`,
                  }
                : undefined
            }
          />
          {/* The round picture: all of a profile picture's frame; for a person, where FACE_POSITION cuts it. */}
          {(kind === "profile" || kind === "team") && (
            <span
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute inset-x-0 aspect-square rounded-full border-2 border-white/90",
                kind === "profile" ? "top-0 shadow-[0_0_0_999px_rgb(0_0_0/0.45)]" : "top-[6%] shadow-[0_0_0_1px_rgb(0_0_0/0.35)]"
              )}
            />
          )}
        </div>

        <div className="mx-auto flex w-full max-w-80 items-center gap-3">
          <ZoomOut className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <input
            type="range"
            min={1}
            max={canZoom ? maxZoom : 1.01}
            step={0.01}
            value={zoom}
            disabled={!ready || !canZoom || saving}
            onChange={(e) => zoomTo(Number(e.target.value))}
            aria-label={t("website.frame.zoom")}
            aria-valuetext={`${Math.round(zoom * 100)}%`}
            className="h-11 w-full accent-primary disabled:opacity-50 md:h-8"
          />
          <ZoomIn className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </div>
        {ready && !canZoom && <p className="-mt-2 text-center text-xs text-muted-foreground">{t("website.frame.noZoom")}</p>}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {rest > 1 && (
            <Button variant="ghost" className="mr-auto min-h-11 md:min-h-9" onClick={onCentreAll}>
              {t("website.frame.centreAll", { n: rest })}
            </Button>
          )}
          <Button variant="outline" className="min-h-11 md:min-h-9" disabled={saving} onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button className="min-h-11 md:min-h-9" disabled={!crop || saving} onClick={() => crop && onUse(crop)}>
            {saving ? t("website.frame.saving") : t("website.frame.use")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
