/**
 * The salon's address as Settings › Salon asks for it: street, town and
 * postcode. It is stored as one line of text ("47 Bridge Street, Town, AB1
 * 2CD", OrganizationSettings.siteAddress), which is what the salon's page,
 * its map links and clients' calendar files read. Addresses from before the
 * boxes were typed freely, so reading one is a best guess the owner can put
 * right; nothing is rewritten until they change it.
 */

export interface SalonAddress {
  street: string;
  town: string;
  postcode: string;
}

/** Most characters in each box: together, with commas, within SITE_ADDRESS_MAX. */
export const ADDRESS_MAX = { street: 120, town: 60, postcode: 10 } as const;

const POSTCODE = /^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/;
const POSTCODE_WITHIN = /\b[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}\b/gi;
const COUNTRY = /^(uk|united kingdom|great britain)$/i;

/** "ab12cd" as "AB1 2CD". Anything too short to split is only put in capitals. */
export function tidyPostcode(raw: string): string {
  const flat = raw.toUpperCase().replace(/\s+/g, "");
  return flat.length > 4 ? `${flat.slice(0, -3)} ${flat.slice(-3)}` : flat;
}

const pieces = (text: string) => text.split(/[\n,]/).map((p) => p.replace(/\s+/g, " ").trim()).filter(Boolean);

/** One line, as stored. Blank when every box is. */
export function formatAddress(a: SalonAddress): string {
  return [...pieces(a.street), ...pieces(a.town), tidyPostcode(a.postcode)].filter(Boolean).join(", ");
}

/** The boxes for a stored address, however it was typed. Every word of it lands in one of them. */
export function parseAddress(raw: string): SalonAddress {
  const found = [...raw.matchAll(POSTCODE_WITHIN)].at(-1);
  const postcode = found ? tidyPostcode(found[0]) : "";
  const rest = pieces(found ? `${raw.slice(0, found.index)},${raw.slice(found.index + found[0].length)}` : raw);
  if (rest.length > 1 && COUNTRY.test(rest[rest.length - 1])) rest.pop();
  // The last piece is the town, unless it has a number in it ("47 Bridge
  // Street") or it is all there is beside a postcode ("Bridge Street AB1 2CD").
  const last = rest[rest.length - 1];
  const hasTown = last !== undefined && !/\d/.test(last) && (rest.length > 1 || !postcode);
  return {
    street: (hasTown ? rest.slice(0, -1) : rest).join(", "),
    town: hasTown ? last : "",
    postcode,
  };
}

export type AddressProblem = "town" | "postcodeMissing" | "postcodeWrong";

/**
 * What is wrong with an address, or null. A blank one is fine, and so is a
 * town alone (someone who works from clients' homes); a street needs the rest.
 */
export function addressProblem(a: SalonAddress): AddressProblem | null {
  const postcode = tidyPostcode(a.postcode);
  if (postcode && !POSTCODE.test(postcode)) return "postcodeWrong";
  if (!a.street.trim()) return null;
  if (!a.town.trim()) return "town";
  return postcode ? null : "postcodeMissing";
}
