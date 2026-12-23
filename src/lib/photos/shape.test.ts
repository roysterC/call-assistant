import { describe, expect, it } from "vitest";
import { bigEnough, clampCrop, cropHeight, defaultCrop, parseCrop, tightestCrop, widestCrop, zoomCrop } from "./shape";

describe("photo shapes", () => {
  it("starts with as much as fits, from the middle, a person a little above it", () => {
    expect(defaultCrop("work", 2000, 1000)).toEqual({ x: 0.25, y: 0, w: 0.5 });
    expect(defaultCrop("cover", 3000, 3000).y).toBeCloseTo(1 / 3);
    expect(defaultCrop("team", 1000, 2000).y).toBeCloseTo(0.375 * 0.3);
  });

  it("keeps the frame inside the photo, and sharp", () => {
    const c = clampCrop("cover", 2400, 1600, { x: 0.9, y: 0.9, w: 0.01 });
    expect(c.w).toBeCloseTo(0.5);
    expect(c.x + c.w).toBeLessThanOrEqual(1);
    expect(c.y + cropHeight("cover", 2400, 1600, c.w)).toBeLessThanOrEqual(1);
    // Measured on the copy that is kept (3000 across), so framing again allows the same.
    expect(tightestCrop("cover", 6000, 4000)).toBeCloseTo(0.4);
    // Already too small: all of it, no zoom.
    expect(tightestCrop("cover", 900, 600)).toBe(widestCrop("cover", 900, 600));
  });

  it("zooms about the middle of the frame", () => {
    const c = zoomCrop("work", 2000, 2000, { x: 0.2, y: 0.2, w: 0.6 }, 0.4);
    expect(c.x).toBeCloseTo(0.3);
    expect(c.y).toBeCloseTo(0.3);
  });

  it("knows which photos are big enough", () => {
    expect(bigEnough("cover", 1200, 400)).toBe(true);
    expect(bigEnough("cover", 1500, 300)).toBe(false);
    expect(bigEnough("team", 300, 300)).toBe(true);
  });

  it("reads only a real crop", () => {
    expect(parseCrop({ x: 0, y: 0.5, w: 0.5, extra: 1 })).toEqual({ x: 0, y: 0.5, w: 0.5 });
    for (const bad of [null, "x", {}, { x: 0, y: 0, w: 0 }, { x: -1, y: 0, w: 1 }, { x: NaN, y: 0, w: 1 }]) expect(parseCrop(bad)).toBeNull();
  });
});
