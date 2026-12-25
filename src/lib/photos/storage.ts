/**
 * Where salons' photos live: a Cloudflare R2 bucket, served from a public
 * address in front of it (a custom domain on the bucket, cached by
 * Cloudflare). Never the box's own disk, which they would fill, and which a
 * move to a new box would lose.
 *
 * Set up on the box's .env (README, "Salons' photos"):
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY  an R2 API token
 *                                                          for this bucket only
 *   R2_BUCKET                                              the bucket's name
 *   PHOTOS_PUBLIC_URL                                      e.g. https://photos.getkikai.com
 *
 * Unset, photos can't be added (photosReady() says so, and the screens say
 * so too); everything else works as before.
 *
 * R2 speaks the S3 API, signed with AWS's scheme (aws4fetch, no SDK).
 */

import { AwsClient } from "aws4fetch";

interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicUrl: string;
}

export function r2Config(env: Record<string, string | undefined> = process.env): R2Config | null {
  const accountId = env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = env.R2_BUCKET?.trim();
  const publicUrl = env.PHOTOS_PUBLIC_URL?.trim().replace(/\/+$/, "");
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicUrl) return null;
  if (!/^https:\/\//.test(publicUrl)) return null;
  return { accountId, accessKeyId, secretAccessKey, bucket, publicUrl };
}

/** Whether photos can be stored here at all. */
export function photosReady(): boolean {
  return r2Config() !== null;
}

/** A stored file's public address. Keys are made by this code only (photoFolder). */
export function photoUrl(key: string, env: Record<string, string | undefined> = process.env): string | null {
  const cfg = r2Config(env);
  return cfg ? `${cfg.publicUrl}/${key}` : null;
}

/**
 * Where one photo's files go (each of its sizes, "1400.webp"…): a new
 * folder under the salon's own, with a random name, so a photo's address
 * can't be guessed from another, and a replaced photo never shows the old
 * one from a cache.
 */
export function photoFolder(organizationId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(organizationId)) throw new Error("Bad organisation id for a photo folder.");
  return `salons/${organizationId}/${crypto.randomUUID()}`;
}

/** One file in a photo's folder. */
export function photoFileKey(folder: string, name: string): string {
  if (!/^salons\/[A-Za-z0-9_-]+\/[0-9a-f-]{36}$/.test(folder)) throw new Error("Bad photo folder.");
  if (!/^[0-9]+\.webp$/.test(name)) throw new Error("Bad photo file name.");
  return `${folder}/${name}`;
}

function client(cfg: R2Config) {
  return new AwsClient({ accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey, service: "s3", region: "auto" });
}

function objectUrl(cfg: R2Config, key: string): string {
  const path = key.split("/").map(encodeURIComponent).join("/");
  return `https://${cfg.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(cfg.bucket)}/${path}`;
}

/** Store a file. Cached for a year: a key is never reused (photoKey). */
export async function putPhoto(key: string, body: Uint8Array, contentType: string): Promise<void> {
  const cfg = r2Config();
  if (!cfg) throw new Error("Photo storage isn't set up (R2_* and PHOTOS_PUBLIC_URL).");
  // A copy in its own ArrayBuffer: what fetch accepts as a body.
  const bytes = new Uint8Array(body);
  // Signed by aws4fetch, but sent as plain bytes rather than as its signed
  // Request: inside the Next.js server a Request's body goes out as a stream
  // with no Content-Length, and R2 refuses a PUT without one (411).
  const signed = await client(cfg).sign(objectUrl(cfg, key), {
    method: "PUT",
    body: bytes,
    headers: {
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=31536000, immutable",
    },
  });
  const res = await fetch(signed.url, { method: "PUT", headers: signed.headers, body: bytes });
  if (!res.ok) throw new Error(`Photo storage refused the upload (${res.status}${await refusalOf(res)}).`);
}

/** A stored file's bytes. */
export async function getPhoto(key: string): Promise<Buffer> {
  const cfg = r2Config();
  if (!cfg) throw new Error("Photo storage isn't set up (R2_* and PHOTOS_PUBLIC_URL).");
  const res = await client(cfg).fetch(objectUrl(cfg, key));
  if (!res.ok) throw new Error(`Photo storage refused the read (${res.status}${await refusalOf(res)}).`);
  return Buffer.from(await res.arrayBuffer());
}

/** Remove a file. Already gone counts as done. */
export async function deletePhoto(key: string): Promise<void> {
  const cfg = r2Config();
  if (!cfg) return;
  await deleteKey(cfg, key);
}

/** The folder holding every photo a salon has ever stored. */
export function salonFolder(organizationId: string): string {
  if (!/^[A-Za-z0-9_-]+$/.test(organizationId)) throw new Error("Bad organisation id for a photo folder.");
  return `salons/${organizationId}/`;
}

/** The keys in one page of a bucket listing (S3 ListObjectsV2's XML), and where the next page starts. */
export function parseListing(xml: string): { keys: string[]; next: string | null } {
  const unescape = (v: string) =>
    v.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
  const keys = [...xml.matchAll(/<Key>([^<]*)<\/Key>/g)].map((m) => unescape(m[1]));
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
  const token = xml.match(/<NextContinuationToken>([^<]*)<\/NextContinuationToken>/)?.[1];
  return { keys, next: truncated && token ? unescape(token) : null };
}

/**
 * Remove every file under a salon's folder: its photos, and anything an
 * upload that failed part-way left behind. For a salon being deleted, whose
 * photo rows go with it. Returns how many files went.
 */
export async function deleteSalonFolder(organizationId: string): Promise<number> {
  const cfg = r2Config();
  if (!cfg) return 0;
  const prefix = salonFolder(organizationId);
  const s3 = client(cfg);
  const bucketUrl = `https://${cfg.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(cfg.bucket)}`;
  let removed = 0;
  let token: string | null = null;
  // A page at a time: listed, then deleted, then the next (the token marks
  // the last key listed, so deleting behind it moves nothing).
  for (let pages = 0; pages < 1000; pages++) {
    const q = new URLSearchParams({ "list-type": "2", prefix, "max-keys": "1000" });
    if (token) q.set("continuation-token", token);
    const res = await s3.fetch(`${bucketUrl}?${q}`);
    if (!res.ok) throw new Error(`Photo storage refused the listing (${res.status}${await refusalOf(res)}).`);
    const page = parseListing(await res.text());
    // Only this salon's own files, whatever the listing says.
    const keys = page.keys.filter((k) => k.startsWith(prefix));
    for (let i = 0; i < keys.length; i += 20) {
      await Promise.all(keys.slice(i, i + 20).map((k) => deleteKey(cfg, k)));
    }
    removed += keys.length;
    if (!page.next) return removed;
    token = page.next;
  }
  throw new Error("Photo storage listing did not end.");
}

/**
 * R2's own reason for refusing, from its XML error ("InvalidArgument:
 * Credential access key has length 64, should be 32"), for the log: the
 * status alone can't tell a bad key from a wrong bucket. It holds no secrets.
 */
export async function refusalOf(res: Response): Promise<string> {
  const xml = await res.text().catch(() => "");
  const code = xml.match(/<Code>([^<]{1,100})<\/Code>/)?.[1];
  const message = xml.match(/<Message>([^<]{1,300})<\/Message>/)?.[1];
  return code || message ? `, ${[code, message].filter(Boolean).join(": ")}` : "";
}

async function deleteKey(cfg: R2Config, key: string): Promise<void> {
  const res = await client(cfg).fetch(objectUrl(cfg, key), { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw new Error(`Photo storage refused the delete (${res.status}${await refusalOf(res)}).`);
}
