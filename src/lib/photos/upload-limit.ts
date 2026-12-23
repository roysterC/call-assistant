/** How many photos a salon may have processed in an hour, new or framed again. */

/** Plenty for an owner adding a gallery; more is a loop or a misuse. */
const PER_HOUR = 120;
const g = globalThis as unknown as { __photoUploads?: Map<string, number[]> };
const recent: Map<string, number[]> = (g.__photoUploads ??= new Map());

/** Counts one, or answers false when there have been too many. */
export function takePhotoTurn(organizationId: string): boolean {
  const now = Date.now();
  const times = (recent.get(organizationId) ?? []).filter((t) => now - t < 60 * 60_000);
  const ok = times.length < PER_HOUR;
  if (ok) times.push(now);
  recent.set(organizationId, times);
  return ok;
}
