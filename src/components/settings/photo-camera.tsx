"use client";

/**
 * The camera on the corner of a picture in Settings: what changes it. With a
 * picture there, it opens its options (Change, Adjust, Remove) and what size
 * and formats to use: a small menu beside it, or on a phone a sheet from the
 * bottom. With none, there is only one thing to do, so it goes straight to
 * choosing a photo. Hovered or reached by keyboard, it says what it does.
 *
 * It is placed by its parent, which must be `relative`, through `className`.
 */

import { useState } from "react";
import { Camera, Crop, ImageUp, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/components/providers/language-provider";
import type { MessageKey } from "@/lib/i18n";
import { useIsPhone } from "@/lib/use-is-phone";
import { cn } from "@/lib/utils";

/** Work photos have their own panel (site-photos.tsx), with their group and place. */
export type CameraKind = "cover" | "profile" | "team";

const BUTTON =
  "group/camera absolute z-10 flex size-11 cursor-pointer items-center justify-center rounded-full outline-none disabled:cursor-not-allowed disabled:opacity-60";

/** What is drawn inside the 44px button: the badge, and its label on hover. */
function Badge({ label }: { label: string }) {
  return (
    <>
      <span
        aria-hidden="true"
        className="flex size-[34px] items-center justify-center rounded-full border-[3px] border-card bg-primary text-primary-foreground transition-colors group-hover/camera:bg-foreground group-focus-visible/camera:ring-3 group-focus-visible/camera:ring-ring group-data-popup-open/camera:bg-foreground"
      >
        <Camera className="size-4" />
      </span>
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-full right-1/2 translate-x-1/2 rounded-lg bg-foreground px-2 py-1 text-xs font-medium whitespace-nowrap text-background opacity-0 transition-opacity group-hover/camera:opacity-100 group-focus-visible/camera:opacity-100 group-disabled/camera:hidden group-data-popup-open/camera:hidden"
      >
        {label}
      </span>
    </>
  );
}

export function PhotoCamera({
  kind,
  title,
  thumb,
  spec,
  disabled,
  onPick,
  onAdjust,
  onRemove,
  className,
}: {
  kind: CameraKind;
  /** Whose or what picture it is, at the top of the phone's sheet. */
  title: string;
  /** The picture there now, small, for the phone's sheet; null when there is none. */
  thumb: React.ReactNode | null;
  /** The size and formats to use. */
  spec: React.ReactNode;
  disabled: boolean;
  /** Choose a photo: the first, or one in this one's place. */
  onPick: () => void;
  onAdjust: () => void;
  onRemove: () => void;
  className?: string;
}) {
  const { t } = useT();
  const isPhone = useIsPhone();
  const [sheet, setSheet] = useState(false);
  const word = (what: "add" | "change" | "adjust" | "remove") => t(`website.camera.${kind}.${what}` as MessageKey);

  if (!thumb) {
    return (
      <button type="button" aria-label={word("add")} disabled={disabled} onClick={onPick} className={cn(BUTTON, className)}>
        <Badge label={word("add")} />
      </button>
    );
  }

  const options = [
    { label: word("change"), Icon: ImageUp, run: onPick, stop: false },
    { label: word("adjust"), Icon: Crop, run: onAdjust, stop: false },
    { label: word("remove"), Icon: Trash2, run: onRemove, stop: true },
  ];

  if (isPhone) {
    return (
      <>
        <button
          type="button"
          aria-label={word("change")}
          aria-haspopup="dialog"
          disabled={disabled}
          onClick={() => setSheet(true)}
          className={cn(BUTTON, className)}
        >
          <Badge label={word("change")} />
        </button>
        <Dialog open={sheet} onOpenChange={setSheet}>
          <DialogContent dimNested showCloseButton={false} className={cn("gap-1 px-3 pt-3", PHONE_SHEET)}>
            <div className="mx-auto mb-2 h-1.5 w-10 rounded-full bg-tea-green-700" aria-hidden="true" />
            <div className="flex items-center gap-3.5 px-3 pb-2">
              {thumb}
              <DialogTitle className="min-w-0 text-[17px] leading-snug">{title}</DialogTitle>
            </div>
            {options.map(({ label, Icon, run, stop }) => (
              <button
                key={label}
                type="button"
                onClick={() => {
                  setSheet(false);
                  run();
                }}
                className={cn(
                  "flex min-h-[54px] w-full items-center gap-3 rounded-xl px-3 text-left text-base font-medium outline-none active:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50",
                  stop && "text-destructive"
                )}
              >
                <Icon className="size-5 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
            <DialogDescription render={<div />} className="mx-3 mt-1 mb-3 border-t pt-3">
              {spec}
            </DialogDescription>
            <Button variant="secondary" className="h-12 w-full rounded-2xl text-base font-semibold" onClick={() => setSheet(false)}>
              {t("common.cancel")}
            </Button>
          </DialogContent>
        </Dialog>
      </>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={word("change")} disabled={disabled} className={cn(BUTTON, className)}>
        <Badge label={word("change")} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align={kind === "cover" ? "end" : "start"} className="w-64 rounded-2xl p-1.5">
        {options.map(({ label, Icon, run, stop }) => (
          <DropdownMenuItem
            key={label}
            variant={stop ? "destructive" : "default"}
            onClick={run}
            className="min-h-11 cursor-pointer gap-3 rounded-[10px] px-3 text-[15px] font-medium"
          >
            <Icon className="size-[18px]" aria-hidden="true" />
            {label}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator className="mx-1.5" />
        <div className="px-3 pt-1 pb-2">{spec}</div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
