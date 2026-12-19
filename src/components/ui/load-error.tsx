"use client";

import { RotateCw, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useT } from "@/components/providers/language-provider";

/**
 * What a screen (or a part of one) shows when it could not load: what did
 * not load, why it might be, and Try again. One for every screen, so they
 * read and behave alike: an alert, a 44px button on a phone, and focus kept
 * on it when a retry fails too.
 */
export function LoadError({
  title,
  onRetry,
  hint,
  icon,
  retried = false,
  className,
}: {
  /** "Clients couldn't be loaded." */
  title: string;
  onRetry: () => void;
  /** Said when the cause is known; otherwise one line for either. */
  hint?: string;
  icon?: LucideIcon;
  /** A Try again has been pressed: focus stays on it. */
  retried?: boolean;
  className?: string;
}) {
  const { t } = useT();
  return (
    <div role="alert" className={className}>
      <EmptyState
        icon={icon}
        title={title}
        hint={hint ?? t("common.loadFailedHint")}
        action={
          <Button variant="outline" className="phone:h-11" autoFocus={retried} onClick={onRetry}>
            <RotateCw aria-hidden="true" />
            {t("common.tryAgain")}
          </Button>
        }
      />
    </div>
  );
}
