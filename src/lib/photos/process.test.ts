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
    expect(out.height).toBe(1400);
    const meta = await sharp(out.files[0].data).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(1400);
  });

  it("takes a long, low banner, as a social media header is", async () => {
    const out = await processPhoto("cover", upload(await jpeg(1500, 500)));
    expect(out.files.map((f) => f.width)).toEqual([1500, 1200, 640]);
    expect(out.height).toBe(500);
  });

  it("cuts every kind to its own shape, whatever is sent", async () => {
    for (const [kind, ratio] of [["cover", 3], ["profile", 1], ["work", 1], ["team", 4 / 5]] as const) {
      // An odd size, so rounding is covered.
      const out = await processPhoto(kind, upload(await jpeg(1301, 903)));
      for (const f of out.files) {
        const m = await sharp(f.data).metadata();
        expect(m.width).toBe(f.width);
        expect(m.height).toBe(Math.round(f.width / ratio));
      }
    }
  }, 20_000);

  it("shows the part that was framed", async () => {
    // Left half red, right half blue.
    const blue = await sharp({ create: { width: 1000, height: 1000, channels: 3, background: "#00f" } }).png().toBuffer();
    const data = await sharp({ create: { width: 2000, height: 1000, channels: 3, background: "#f00" } })
      .composite([{ input: blue, left: 1000, top: 0 }])
      .jpeg()
      .toBuffer();
    const at = async (x: number) => {
      const out = await processPhoto("work", upload(data), { x, y: 0, w: 0.5 });
      return (await sharp(out.files[0].data).stats()).channels.map((c) => Math.round(c.mean / 255));
    };
    expect(await at(0)).toEqual([1, 0, 0]);
    expect(await at(0.5)).toEqual([0, 0, 1]);
    // Past the edge: brought back inside.
    expect(await at(1)).toEqual([0, 0, 1]);
  });

  it("caps the large size at the photo's own width", async () => {
    const out = await processPhoto("work", upload(await jpeg(1000, 800)));
    expect(out.files.map((f) => f.width)).toEqual([800, 600]);
  });

  it("turns a phone photo the right way up, and keeps no metadata", async () => {
    // Stored sideways (1200x800) with "rotate 90": seen as 800 wide, 1200 tall.
    const out = await processPhoto("work", upload(await jpeg(1200, 800, 6)));
    expect(out.files[0].width).toBe(800);
    const meta = await sharp(out.files[0].data).metadata();
    expect(meta.height).toBe(800);
    // The uncut copy too.
    const whole = await sharp(out.source.data).metadata();
    expect([whole.width, whole.height]).toEqual([800, 1200]);
    expect(whole.exif).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(meta.exif).toBeUndefined();
  });

  it("refuses what it can't use, saying what to do", async () => {
    const small = await jpeg(400, 300);
    await expect(processPhoto("cover", upload(small))).rejects.toThrow(/too small.*1200 x 400 pixels/);
    await expect(processPhoto("cover", upload(await jpeg(1000, 600)))).rejects.toThrow(/1200 x 400 pixels/);
    await expect(processPhoto("work", upload(small, "IMG_1.HEIC", "image/heic"))).rejects.toThrow(/HEIC/);
    await expect(processPhoto("work", upload(small, "menu.pdf", "application/pdf"))).rejects.toThrow(PhotoError);
    await expect(processPhoto("work", { ...upload(small), size: 21 * 1024 * 1024 })).rejects.toThrow(/over 20 MB/);
    await expect(processPhoto("work", upload(Buffer.from("not an image")))).rejects.toThrow(/couldn't be opened/);
  });
});
