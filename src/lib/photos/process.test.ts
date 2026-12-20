import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { PhotoError, processPhoto } from "./process";

async function jpeg(width: number, height: number, orientation?: number) {
  let img = sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 160 } } }).jpeg();
  if (orientation) img = img.withMetadata({ orientation });
  return img.toBuffer();
}

const upload = (data: Buffer, name = "photo.jpg", type = "image/jpeg") => ({ name, type, size: data.length, data });

describe("processPhoto", () => {
  it("saves each size as WebP, largest first, never enlarged", async () => {
    const out = await processPhoto("work", upload(await jpeg(3000, 2000)));
    expect(out.files.map((f) => f.width)).toEqual([1400, 600]);
    expect(out.width).toBe(1400);
    expect(out.height).toBe(933);
    const meta = await sharp(out.files[0].data).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(1400);
  });

  it("takes a long, low banner, as a social media header is", async () => {
    const out = await processPhoto("cover", upload(await jpeg(1500, 500)));
    expect(out.files.map((f) => f.width)).toEqual([1500, 1200, 640]);
    expect(out.height).toBe(500);
  });

  it("caps the large size at the photo's own width", async () => {
    const out = await processPhoto("work", upload(await jpeg(1000, 800)));
    expect(out.files.map((f) => f.width)).toEqual([1000, 600]);
  });

  it("turns a phone photo the right way up, and keeps no metadata", async () => {
    // Stored sideways (1200x800) with "rotate 90": seen as 800 wide, 1200 tall.
    const out = await processPhoto("work", upload(await jpeg(1200, 800, 6)));
    expect(out.files[0].width).toBe(800);
    const meta = await sharp(out.files[0].data).metadata();
    expect(meta.height).toBe(1200);
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
  });

  it("refuses what it can't use, saying what to do", async () => {
    const small = await jpeg(400, 300);
    await expect(processPhoto("cover", upload(small))).rejects.toThrow(/too small.*400 pixels/);
    await expect(processPhoto("cover", upload(await jpeg(1000, 600)))).rejects.toThrow(/1200 pixels wide/);
    await expect(processPhoto("work", upload(small, "IMG_1.HEIC", "image/heic"))).rejects.toThrow(/HEIC/);
    await expect(processPhoto("work", upload(small, "menu.pdf", "application/pdf"))).rejects.toThrow(PhotoError);
    await expect(processPhoto("work", { ...upload(small), size: 21 * 1024 * 1024 })).rejects.toThrow(/over 20 MB/);
    await expect(processPhoto("work", upload(Buffer.from("not an image")))).rejects.toThrow(/couldn't be opened/);
  });
});
