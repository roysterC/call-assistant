"use client";

/**
 * Booking on a website the salon already has, in a popup from Settings ›
 * Website & booking ("Already have a website?"): the script to paste once
 * (public/book.js), then either a Book button or booking on a page of its
 * own. Not needed for the salon's Kikai page.
 */

import { useState } from "react";
import { Check, ChevronRight, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, PHONE_SHEET } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/segmented";
import { useT } from "@/components/providers/language-provider";
import { cn } from "@/lib/utils";

/** Text to copy, with its Copy button. */
export function CopyCode({ value, label }: { value: string; label?: string }) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // No clipboard: the text is on screen to select by hand.
    }
  };
  return (
    <div className="flex items-center gap-2">
      <code
        aria-label={label}
        className="min-w-0 flex-1 overflow-x-auto whitespace-pre rounded-lg bg-muted px-3 py-2.5 font-mono text-xs leading-relaxed"
      >
        {value}
      </code>
      <Button type="button" variant="outline" className="h-11 shrink-0 gap-1.5 md:h-9" onClick={copy}>
        {copied ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
        {copied ? t("online.copied") : t("online.copy")}
      </Button>
    </div>
  );
}

export function OwnSiteBooking({
  open,
  onOpenChange,
  origin,
  slug,
  bookingLink,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where book.js is served. */
  origin: string;
  slug: string;
  /** The salon's booking address, for a plain link. */
  bookingLink: string;
}) {
  const { t } = useT();
  const [how, setHow] = useState<"button" | "page">("button");
  const [more, setMore] = useState(false);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={cn("gap-0 p-0 sm:max-w-[38rem]", PHONE_SHEET, "phone:flex phone:flex-col phone:overflow-hidden")}>
        <DialogHeader className="px-5 pt-5 pr-14 md:px-6">
          <DialogTitle className="font-heading text-lg font-semibold">{t("ownSite.title")}</DialogTitle>
          <DialogDescription className="text-[13px]">{t("ownSite.sub")}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pt-4 pb-5 md:px-6">
          <Segmented
            label={t("ownSite.how")}
            value={how}
            onChange={setHow}
            options={[
              { value: "button", label: t("ownSite.button") },
              { value: "page", label: t("ownSite.page") },
            ]}
          />

          <ol className="space-y-4">
            <li className="space-y-2">
              <p className="text-sm font-semibold">{t("ownSite.step1")}</p>
              <CopyCode value={`<script src="${origin}/book.js" data-salon="${slug}" async></script>`} label={t("ownSite.step1")} />
            </li>
            {how === "button" ? (
              <li className="space-y-2">
                <p className="text-sm font-semibold">{t("ownSite.step2Button")}</p>
                <p className="text-[13px] text-muted-foreground">{t("ownSite.step2ButtonHow", { attr: "data-kikai-book" })}</p>
                <CopyCode value={bookingLink} label={t("online.bookingLink")} />
              </li>
            ) : (
              <li className="space-y-2">
                <p className="text-sm font-semibold">{t("ownSite.step2Page")}</p>
                <CopyCode value={`<div data-kikai-book-inline></div>`} label={t("ownSite.step2Page")} />
              </li>
            )}
          </ol>

          <p className="text-[13px] text-muted-foreground">{t("ownSite.works")}</p>

          <div className="border-t pt-3">
            <button
              type="button"
              onClick={() => setMore(!more)}
              aria-expanded={more}
              className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary md:min-h-9"
            >
              <ChevronRight className={cn("h-4 w-4 transition-transform", more && "rotate-90")} aria-hidden="true" />
              {t("ownSite.more")}
            </button>
            {more && (
              <p className="pt-1 text-[13px] text-muted-foreground">
                {t("online.addService", { service: 'data-service="Gel polish"', button: 'data-button="Book now"' })}
              </p>
            )}
          </div>
        </div>

        <DialogFooter className="m-0 flex-row items-center justify-end gap-2 rounded-none border-t bg-popover px-5 py-3.5 md:px-6">
          <Button type="button" variant="outline" className="h-11 px-6 md:h-10" onClick={() => onOpenChange(false)}>
            {t("ownSite.close")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
