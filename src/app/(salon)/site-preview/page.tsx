import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { isErrorResponse, requireTenant } from "@/lib/tenant";
import { loadOnlineSalon } from "@/lib/online-booking";
import { SitePreview } from "@/components/online-booking/site-preview";

/**
 * The owner's own salon page, for the phone-shaped preview in Settings ›
 * Website & booking: shown there in a frame (only this site may frame it,
 * src/lib/security-headers.ts), and changed as they type, before they save,
 * by messages from that page (site-preview.tsx).
 *
 * Signed in, for the salon's own team (the proxy sends anyone else to the
 * login). Shown as it would be with the website and booking switched on,
 * so there is something to judge before either is.
 */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Preview", robots: { index: false } };

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function SitePreviewPage({ searchParams }: Props) {
  const q = await searchParams;
  const asOrg = typeof q.asOrg === "string" ? q.asOrg : null;
  // requireTenant reads the session itself; the URL carries a super-admin's ?asOrg.
  const url = new URL("http://preview/site-preview");
  if (asOrg) url.searchParams.set("asOrg", asOrg);
  const tenant = await requireTenant(new Request(url, { headers: await headers() }), { members: true });
  if (isErrorResponse(tenant)) notFound();

  const org = await prisma.organization.findUnique({ where: { id: tenant.organizationId }, select: { slug: true } });
  const online = org?.slug ? await loadOnlineSalon(org.slug, { preview: true }) : null;
  if (!online) notFound();
  return <SitePreview salon={online.salon} takesBookings={online.takesBookings} />;
}
