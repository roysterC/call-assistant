import type { Metadata, Viewport } from "next";
import { CREAM } from "@/components/online-booking/fonts";
import { SalonSite } from "@/components/online-booking/salon-site";
import { salonChatSiteId } from "@/lib/salon-chat";
import { designChatsFor } from "@/lib/receptionist/design-chats";
import { designMessageLink } from "@/lib/online-booking/salon-page";
import { loadCachedSalonPage } from "@/lib/online-booking/cached-page";

/**
 * A salon's own website, built from its CRM settings (src/lib/online-booking).
 * Only there once the salon has switched on online booking in Settings.
 *
 * Cached: rendered once and served to everyone for up to a minute, then
 * rendered again in the background; at once when the salon saves its
 * settings, team, photos or chats (src/lib/online-booking/page-cache.ts).
 * So nothing here may depend on who is asking: no cookies, no headers, no
 * query. The address it is served on comes in the path, from the proxy
 * (src/lib/booking-host.ts, salonPageRewrite); the booking flow reads its
 * query in the browser. Free times are never part of it: the flow fetches
 * them live (src/app/api/book).
 */
export const revalidate = 60;
/** Every salon on demand, none at build. */
export const dynamicParams = true;
export function generateStaticParams(): { via: string; slug: string }[] {
  return [];
}
/** The phone's own bar above the page in the page's cream, not the app's green. */
export const viewport: Viewport = { themeColor: CREAM };

type Props = { params: Promise<{ via: string; slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { via, slug } = await params;
  const { online, urls } = await loadCachedSalonPage(via, slug, "/");
  const { salon } = online;
  return {
    title: salon.name,
    description: salon.headline ?? salon.about ?? `Book online with ${salon.name}.`,
    // One address for search engines, the salon's own or the booking one.
    ...(urls.absoluteHome ? { alternates: { canonical: urls.absoluteHome } } : {}),
  };
}

export default async function CachedSalonPage({ params }: Props) {
  const { via, slug } = await params;
  const { online, urls } = await loadCachedSalonPage(via, slug, "/");
  const [chat, designChats] = await Promise.all([
    salonChatSiteId(online.organizationId),
    designChatsFor(online.organizationId).catch(() => null),
  ]);
  return (
    <>
      <SalonSite
        salon={online.salon}
        takesBookings={online.takesBookings}
        bookPath={urls.book}
        messageUs={designMessageLink(designChats)}
      />
      {/*
        The salon's chat (src/lib/salon-chat.ts), from this same address so
        the booking address serves it too. Its button opens booking; on a
        phone it sits above the page's own "Book" bar.
      */}
      {chat && (
        <script
          src="/widget.js"
          async
          data-site-id={chat}
          {...(online.takesBookings ? { "data-cta-url": urls.book, "data-cta-label": "Book online" } : {})}
          data-mobile-bottom={online.takesBookings ? "104" : undefined}
        />
      )}
    </>
  );
}
