"use client";

import { useT } from "@/components/providers/language-provider";
import { Loading, Skeleton, SkeletonChips, SkeletonRows, SkeletonTitle } from "@/components/ui/skeleton";

/**
 * Shown while a page's code arrives, so a tap in the menu answers at once
 * instead of the old page sitting there until the new one is ready. Shaped
 * like the page on its way (a list, the diary, a page of cards), so it does
 * not jump when the page lands.
 *
 * Each signed-in section's loading.tsx shows one of these; there is
 * deliberately no app-wide one. A loading boundary makes Next send "200 OK"
 * before the page has run, so a public page's notFound() (a salon's booking
 * page switched off, a used invite link) could only ever be a 200 marked
 * noindex, never a real 404.
 */
function RouteLoading({ shape }: { shape: "page" | "list" | "split" | "diary" }) {
  const { t } = useT();
  const label = t("common.loading");

  if (shape === "diary") {
    return (
      <Loading label={label} className="flex h-full flex-col gap-3 p-4 md:p-6 phone:pt-2.5">
        <div className="flex h-12 items-center gap-2.5">
          <SkeletonTitle className="w-56" />
          <SkeletonChips count={2} className="ml-auto hidden md:flex" />
        </div>
        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: 7 }, (_, i) => (
            <Skeleton key={i} className="h-14 rounded-2xl" />
          ))}
        </div>
        <Skeleton className="min-h-64 flex-1 rounded-2xl" />
      </Loading>
    );
  }

  if (shape === "split") {
    return (
      <Loading label={label} className="flex h-full">
        <div className="flex w-full flex-col border-border md:w-[320px] md:border-r">
          <div className="flex flex-col gap-3 px-4 pb-3 pt-5">
            <SkeletonTitle />
            <SkeletonChips count={3} />
          </div>
          <SkeletonRows count={6} className="px-1" />
        </div>
        <div className="hidden flex-1 md:block" />
      </Loading>
    );
  }

  if (shape === "list") {
    return (
      <Loading label={label} className="flex h-full flex-col gap-3 px-4 pt-5 md:px-5">
        <SkeletonTitle />
        <SkeletonChips count={3} />
        <SkeletonRows count={6} className="-mx-3 max-w-3xl" />
      </Loading>
    );
  }

  return (
    <Loading label={label} className="flex flex-col gap-5">
      <SkeletonTitle />
      <SkeletonChips count={3} />
      <div className="grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-24 rounded-2xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-2xl" />
    </Loading>
  );
}

export function PageLoading() {
  return <RouteLoading shape="page" />;
}
export function ListLoading() {
  return <RouteLoading shape="list" />;
}
export function SplitLoading() {
  return <RouteLoading shape="split" />;
}
export function DiaryLoading() {
  return <RouteLoading shape="diary" />;
}

export default PageLoading;
