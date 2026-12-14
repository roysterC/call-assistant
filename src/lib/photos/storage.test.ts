import { afterEach, describe, expect, it, vi } from "vitest";
import { deleteSalonFolder, parseListing, photoFileKey, photoFolder, photoUrl, r2Config, refusalOf, salonFolder } from "./storage";

const ENV = {
  R2_ACCOUNT_ID: "acc",
  R2_ACCESS_KEY_ID: "id",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BUCKET: "kikai-photos",
  PHOTOS_PUBLIC_URL: "https://photos.getkikai.com/",
};

describe("photo storage", () => {
  it("is set up only with every setting, and an https address", () => {
    expect(r2Config(ENV)).toMatchObject({ bucket: "kikai-photos", publicUrl: "https://photos.getkikai.com" });
    expect(r2Config({ ...ENV, R2_BUCKET: "" })).toBeNull();
    expect(r2Config({ ...ENV, PHOTOS_PUBLIC_URL: "http://photos.getkikai.com" })).toBeNull();
  });

  it("files each salon's photos under its own folder, with a name nobody can guess", () => {
    const a = photoFolder("org_1");
    expect(a).toMatch(/^salons\/org_1\/[0-9a-f-]{36}$/);
    expect(photoFolder("org_1")).not.toBe(a);
    expect(photoFileKey(a, "1400.webp")).toBe(`${a}/1400.webp`);
    expect(() => photoFolder("../other")).toThrow();
    expect(() => photoFileKey(a, "../x.webp")).toThrow();
    expect(() => photoFileKey("salons/../x", "600.webp")).toThrow();
  });

  it("gives the public address, or none when not set up", () => {
    expect(photoUrl("salons/o/k/600.webp", ENV)).toBe("https://photos.getkikai.com/salons/o/k/600.webp");
    expect(photoUrl("salons/o/k/600.webp", {})).toBeNull();
  });
});

describe("removing a deleted salon's photos", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const page = (keys: string[], next?: string) =>
    `<?xml version="1.0"?><ListBucketResult>${keys.map((k) => `<Contents><Key>${k}</Key></Contents>`).join("")}` +
    `<IsTruncated>${next ? "true" : "false"}</IsTruncated>${next ? `<NextContinuationToken>${next}</NextContinuationToken>` : ""}</ListBucketResult>`;

  it("reads a listing page", () => {
    expect(parseListing(page(["salons/o/a/600.webp", "salons/o/a&amp;b"], "t1"))).toEqual({ keys: ["salons/o/a/600.webp", "salons/o/a&b"], next: "t1" });
    expect(parseListing(page([])).next).toBeNull();
  });

  it("deletes every file under the salon's folder, page by page, and nothing else", async () => {
    for (const [k, v] of Object.entries(ENV)) vi.stubEnv(k, v);
    const calls: Array<{ method: string; url: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (req: Request) => {
        calls.push({ method: req.method, url: req.url });
        if (req.method === "GET") {
          const token = new URL(req.url).searchParams.get("continuation-token");
          // A stray key from another folder is never deleted.
          return new Response(token ? page(["salons/org_1/b/600.webp"]) : page(["salons/org_1/a/600.webp", "salons/org_2/x/600.webp"], "t1"));
        }
        return new Response(null, { status: 204 });
      }),
    );
    expect(await deleteSalonFolder("org_1")).toBe(2);
    const lists = calls.filter((c) => c.method === "GET").map((c) => new URL(c.url).searchParams);
    expect(lists.map((q) => q.get("prefix"))).toEqual(["salons/org_1/", "salons/org_1/"]);
    expect(lists[1].get("continuation-token")).toBe("t1");
    const gone = calls.filter((c) => c.method === "DELETE").map((c) => decodeURIComponent(new URL(c.url).pathname));
    expect(gone).toEqual(["/kikai-photos/salons/org_1/a/600.webp", "/kikai-photos/salons/org_1/b/600.webp"]);
  });

  it("does nothing without storage, and refuses an id that could reach another folder", async () => {
    expect(await deleteSalonFolder("org_1")).toBe(0);
    expect(() => salonFolder("../org_2")).toThrow();
    expect(() => salonFolder("")).toThrow();
  });
});

describe("refusalOf", () => {
  it("gives R2's code and message for the log", async () => {
    const xml = "<?xml version=\"1.0\"?><Error><Code>InvalidArgument</Code><Message>Credential access key has length 64, should be 32</Message></Error>";
    expect(await refusalOf(new Response(xml, { status: 400 }))).toBe(", InvalidArgument: Credential access key has length 64, should be 32");
  });
  it("says nothing more when there is no XML", async () => {
    expect(await refusalOf(new Response("", { status: 502 }))).toBe("");
  });
});
