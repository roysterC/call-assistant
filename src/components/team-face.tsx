"use client";

/**
 * A team member's photo wherever the staff app shows who someone is: the
 * diary's columns and lists, the menu, a booking. It is the photo set in
 * Settings › Team, which /api/me brings with it (me-provider.tsx), cut to a
 * circle a little above the middle, where a face usually is. Without one,
 * whatever the caller passes as `fallback` shows: their initials.
 */

import { useMe } from "@/components/providers/me-provider";
import { FACE_POSITION } from "@/lib/photos/shape";
import { stylistInitials } from "@/lib/stylist-colours";
import { cn } from "@/lib/utils";

export interface FacePhoto {
  src: string;
  srcSet: string;
}

/** Someone's photo, by their id, or by name where that's all a booking gives; null without one. */
export function useTeamFace(who: { id?: string | null; name?: string | null }): FacePhoto | null {
  const team = useMe()?.teamFaces ?? [];
  if (who.id) return team.find((f) => f.id === who.id) ?? null;
  const name = who.name?.trim().toLowerCase();
  return (name && team.find((f) => f.name.trim().toLowerCase() === name)) || null;
}

/** The photo itself, in a circle. `className` sizes it; `px` is that size, to pick the file. */
export function FaceImage({ photo, px, className }: { photo: FacePhoto; px: number; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={photo.src}
      srcSet={photo.srcSet}
      sizes={`${px}px`}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={cn("shrink-0 rounded-full bg-muted object-cover", FACE_POSITION, className)}
    />
  );
}

/** Someone's small face beside their name: their photo, or their initials in a quiet circle. */
export function TeamFace({ id, name, className }: { id?: string | null; name: string; className?: string }) {
  const photo = useTeamFace({ id, name });
  if (photo) return <FaceImage photo={photo} px={24} className={cn("size-5", className)} />;
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-tea-green-200 text-[9px] font-semibold text-white", className)}
    >
      {stylistInitials(name)}
    </span>
  );
}

/** The signed-in person: their own team photo, or their initial. */
export function MyFace({ name, className }: { name: string; className?: string }) {
  const photo = useMe()?.photo ?? null;
  if (photo) return <FaceImage photo={photo} px={36} className={className} />;
  return (
    <div
      className={cn("flex shrink-0 items-center justify-center rounded-full bg-tea-green-200 text-xs font-semibold text-cornsilk-500", className)}
    >
      {(name || "?")[0].toUpperCase()}
    </div>
  );
}
