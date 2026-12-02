import { describe, expect, it } from "vitest";
import { photoFileKey, photoFolder, photoUrl, r2Config } from "./storage";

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
