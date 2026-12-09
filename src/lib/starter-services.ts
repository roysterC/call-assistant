/**
 * Lists a salon can start its price list from while setting up: pick the
 * kind of salon, tick what it does, set its prices. Typical lengths are
 * filled in; prices are not, since they are the salon's own.
 *
 * Data, not trades in the app (PRODUCT.md: no trade-specific code): once
 * ticked, a service is the salon's like any it typed, under a group named
 * for the list it came from, and changed or removed in Settings like any.
 * Lengths are typical UK appointment times, to be checked by the salon.
 */

import type { Lang } from "@/lib/i18n";
import type { SalonService } from "@/lib/salon-config";

export const STARTER_KINDS = ["nails", "hair", "lashes", "beauty", "barber"] as const;
export type StarterKind = (typeof STARTER_KINDS)[number];

interface Starter {
  name: Record<Lang, string>;
  minutes: number;
  /** Colour and tint: a skin test 48 hours ahead for a client not seen before. */
  patchTest?: boolean;
}

/** Each list's name, which also names the group its services go into. */
export const STARTER_KIND_NAMES: Record<StarterKind, Record<Lang, string>> = {
  nails: { en: "Nails", vi: "Làm móng" },
  hair: { en: "Hair", vi: "Tóc" },
  lashes: { en: "Lashes & brows", vi: "Mi & mày" },
  beauty: { en: "Beauty", vi: "Làm đẹp" },
  barber: { en: "Barber", vi: "Barber" },
};

const s = (en: string, vi: string, minutes: number, patchTest?: boolean): Starter => ({ name: { en, vi }, minutes, patchTest });

export const STARTER_SERVICES: Record<StarterKind, Starter[]> = {
  nails: [
    s("Gel manicure", "Sơn gel tay", 45),
    s("Gel pedicure", "Sơn gel chân", 60),
    s("Manicure", "Làm móng tay", 30),
    s("Pedicure", "Làm móng chân", 45),
    s("Acrylic full set", "Đắp bột bộ mới", 75),
    s("Acrylic infill", "Dặm bột", 60),
    s("BIAB overlay", "Phủ BIAB", 60),
    s("BIAB infill", "Dặm BIAB", 60),
    s("Gel removal", "Tháo gel", 20),
    s("Nail art", "Vẽ móng", 15),
  ],
  hair: [
    s("Cut & blow-dry", "Cắt và sấy tạo kiểu", 60),
    s("Men's cut", "Cắt tóc nam", 30),
    s("Blow-dry", "Sấy tạo kiểu", 45),
    s("Root colour", "Nhuộm chân tóc", 90, true),
    s("Full head colour", "Nhuộm toàn đầu", 120, true),
    s("Half head highlights", "Highlight nửa đầu", 120, true),
    s("Full head highlights", "Highlight toàn đầu", 150, true),
    s("Toner", "Phủ màu (toner)", 30, true),
    s("Children's cut", "Cắt tóc trẻ em", 30),
  ],
  lashes: [
    s("Classic lashes, full set", "Nối mi classic, bộ mới", 90),
    s("Lash infill", "Dặm mi", 60),
    s("Volume lashes, full set", "Nối mi volume, bộ mới", 120),
    s("Lash lift & tint", "Uốn và nhuộm mi", 60, true),
    s("Brow lamination", "Ép lông mày", 45),
    s("Brow wax & tint", "Wax và nhuộm lông mày", 30, true),
    s("Brow tint", "Nhuộm lông mày", 15, true),
    s("Henna brows", "Nhuộm lông mày henna", 45, true),
  ],
  beauty: [
    s("Express facial", "Chăm sóc da mặt nhanh", 30),
    s("Deep cleansing facial", "Chăm sóc da mặt làm sạch sâu", 60),
    s("Full leg wax", "Wax toàn chân", 45),
    s("Half leg wax", "Wax nửa chân", 30),
    s("Underarm wax", "Wax nách", 15),
    s("Bikini wax", "Wax vùng bikini", 20),
    s("Back massage", "Massage lưng", 30),
    s("Full body massage", "Massage toàn thân", 60),
    s("Spray tan", "Phun nâu da", 20),
  ],
  barber: [
    s("Haircut", "Cắt tóc", 30),
    s("Skin fade", "Cắt fade sát da", 45),
    s("Beard trim", "Tỉa râu", 15),
    s("Cut & beard", "Cắt tóc và tỉa râu", 45),
    s("Hot towel shave", "Cạo râu khăn nóng", 30),
    s("Kids' cut", "Cắt tóc trẻ em", 20),
    s("Buzz cut", "Cắt tóc ngắn bằng tông đơ", 20),
  ],
};

/** The ticked starters as services for the price list, in the reader's language, with no price yet. */
export function startersAsServices(kind: StarterKind, picked: readonly number[], lang: Lang): SalonService[] {
  const list = STARTER_SERVICES[kind];
  return picked
    .filter((i) => list[i])
    .map((i) => ({
      name: list[i].name[lang],
      durationMinutes: list[i].minutes,
      requiresPatchTest: Boolean(list[i].patchTest),
      priceMinor: null,
      treatment: STARTER_KIND_NAMES[kind][lang],
    }));
}
