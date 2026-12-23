import { beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

type Row = {
  id: string;
  organizationId: string;
  kind: string;
  technicianId: string | null;
  categoryId?: string | null;
  alt: string | null;
  folder: string;
  widths: number[];
  width: number;
  height: number;
  sourceFolder: string | null;
  sourceWidth: number | null;
  crop: unknown;
  sortOrder: number;
  createdAt: Date;
};

const db = vi.hoisted(() => ({ rows: [] as Row[], team: ["tech-1"], n: 0 }));
const store = vi.hoisted(() => ({ files: new Map<string, number>(), failAfter: Infinity, log: [] as string[] }));

vi.mock("./storage", async (original) => ({
  ...(await original<typeof import("./storage")>()),
  putPhoto: async (key: string, body: Uint8Array) => {
    if (store.files.size >= store.failAfter) throw new Error("R2 down");
    store.files.set(key, body.length);
    store.log.push(`put ${key}`);
  },
  getPhoto: async (key: string) => {
    if (!store.files.has(key)) throw new Error("not there");
    return jpg;
  },
  deletePhoto: async (key: string) => {
    store.files.delete(key);
    store.log.push(`delete ${key}`);
  },
}));

vi.mock("@/lib/prisma", () => {
  const match = (r: Row, w: Record<string, unknown>) =>
    Object.entries(w).every(([k, v]) =>
      v && typeof v === "object" && "in" in (v as object) ? (v as { in: string[] }).in.includes(r[k as keyof Row] as string) : r[k as keyof Row] === v
    );
  const sitePhoto = {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.filter((r) => match(r, where)).sort((a, b) => a.sortOrder - b.sortOrder),
    findFirst: async ({ where, orderBy }: { where: Record<string, unknown>; orderBy?: { sortOrder: string } }) => {
      const rows = db.rows.filter((r) => match(r, where));
      if (orderBy) rows.sort((a, b) => b.sortOrder - a.sortOrder);
      // A copy, as Prisma gives.
      return rows[0] ? { ...rows[0] } : null;
    },
    count: async ({ where }: { where: Record<string, unknown> }) => db.rows.filter((r) => match(r, where)).length,
    create: async ({ data }: { data: Omit<Row, "id" | "alt" | "createdAt"> }) => {
      const row = { id: `p${++db.n}`, alt: null, createdAt: new Date(), ...data } as Row;
      db.rows.push(row);
      return row;
    },
    deleteMany: async ({ where }: { where: { id: { in: string[] } } }) => {
      db.rows = db.rows.filter((r) => !where.id.in.includes(r.id));
    },
    delete: async ({ where }: { where: { id: string } }) => {
      db.rows = db.rows.filter((r) => r.id !== where.id);
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const rows = db.rows.filter((r) => match(r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      const r = db.rows.find((x) => x.id === where.id)!;
      Object.assign(r, data);
      return r;
    },
  };
  const client = {
    sitePhoto,
    serviceCategory: { findFirst: async ({ where }: { where: { name: { equals: string } } }) => (where.name.equals === "Hair" ? { id: "cat-hair" } : null) },
    technician: { findFirst: async ({ where }: { where: { id: string } }) => (db.team.includes(where.id) ? { id: where.id } : null) },
  };
  return {
    prisma: {
      ...client,
      $transaction: async (arg: unknown) => (typeof arg === "function" ? arg(client) : Promise.all(arg as Promise<unknown>[])),
    },
  };
});

import { addPhoto, MAX_WORK_PHOTOS, recropPhoto, removePhoto, reorderWork, salonPhotos, settingsPhotos, updatePhoto } from "./index";

process.env.R2_ACCOUNT_ID = "acc";
process.env.R2_ACCESS_KEY_ID = "id";
process.env.R2_SECRET_ACCESS_KEY = "secret";
process.env.R2_BUCKET = "kikai-photos";
process.env.PHOTOS_PUBLIC_URL = "https://photos.getkikai.com";

let jpg: Buffer;
const upload = () => ({ name: "p.jpg", type: "image/jpeg", size: jpg.length, data: jpg });

beforeEach(async () => {
  db.rows = [];
  db.n = 0;
  store.files.clear();
  store.failAfter = Infinity;
  store.log = [];
  jpg ??= await sharp({ create: { width: 2000, height: 1500, channels: 3, background: "#c08" } }).jpeg().toBuffer();
});

describe("website photos", () => {
  it("adds work to the end of the gallery, with every size stored and an address for each", async () => {
    await addPhoto("org1", { kind: "work", serviceGroup: " Hair " }, upload());
    const p = await addPhoto("org1", { kind: "work" }, upload());
    expect(db.rows.map((r) => r.sortOrder)).toEqual([0, 1]);
    expect(db.rows[0].categoryId).toBe("cat-hair");
    // Two sizes each, and the uncut copy.
    expect(store.files.size).toBe(6);
    expect(p.src).toMatch(/^https:\/\/photos\.getkikai\.com\/salons\/org1\/[0-9a-f-]{36}\/1400\.webp$/);
    expect(p.srcSet).toMatch(/1400\.webp 1400w, .*600\.webp 600w$/);
  });

  it("replaces a cover, removing the old files only once the new ones are stored", async () => {
    await addPhoto("org1", { kind: "cover" }, upload());
    const oldFolder = db.rows[0].folder;
    store.log = [];
    await addPhoto("org1", { kind: "cover" }, upload());
    expect(db.rows.filter((r) => r.kind === "cover")).toHaveLength(1);
    expect(db.rows[0].folder).not.toBe(oldFolder);
    const firstDelete = store.log.findIndex((l) => l.startsWith("delete"));
    expect(store.log.slice(0, firstDelete).every((l) => l.startsWith("put"))).toBe(true);
    expect([...store.files.keys()].some((k) => k.startsWith(oldFolder))).toBe(false);
  });

  it("leaves nothing behind when storage fails part-way", async () => {
    store.failAfter = 1;
    await expect(addPhoto("org1", { kind: "work" }, upload())).rejects.toThrow("R2 down");
    expect(db.rows).toHaveLength(0);
    expect(store.files.size).toBe(0);
  });

  it("keeps team photos to the salon's own team, and the gallery to its limit", async () => {
    await expect(addPhoto("org1", { kind: "team", technicianId: "someone-else" }, upload())).rejects.toThrow(/isn't on your team/);
    await addPhoto("org1", { kind: "team", technicianId: "tech-1" }, upload());
    expect((await salonPhotos("org1")).team["tech-1"]).toBeTruthy();
    for (let i = 0; i < MAX_WORK_PHOTOS; i++) {
      db.rows.push({ ...db.rows[0], id: `w${i}`, kind: "work", technicianId: null, sortOrder: i });
    }
    await expect(addPhoto("org1", { kind: "work" }, upload())).rejects.toThrow(/the most there's room for/);
  });

  it("tags, reorders and removes only the salon's own photos", async () => {
    const a = await addPhoto("org1", { kind: "work" }, upload());
    const b = await addPhoto("org1", { kind: "work" }, upload());
    expect(await updatePhoto("org2", a.id, { serviceGroup: "Nails" })).toBe(false);
    expect(await updatePhoto("org1", a.id, { serviceGroup: "Nails" })).toBe(true);
    expect(await reorderWork("org1", [a.id])).toBe(false);
    expect(await reorderWork("org1", [b.id, a.id])).toBe(true);
    expect((await salonPhotos("org1")).work.map((p) => p.id)).toEqual([b.id, a.id]);
    expect(await removePhoto("org2", a.id)).toBe(false);
    expect(await removePhoto("org1", a.id)).toBe(true);
    expect(store.files.size).toBe(3);
  });

  it("frames a photo again from its uncut copy, keeping its id, tag and place", async () => {
    const a = await addPhoto("org1", { kind: "work", serviceGroup: "Hair" }, upload());
    await addPhoto("org1", { kind: "work" }, upload());
    const { folder, sourceFolder } = db.rows[0];
    const again = await recropPhoto("org1", a.id, { x: 0.1, y: 0.2, w: 0.5 });
    expect(again).toMatchObject({ id: a.id, original: a.original, crop: { x: 0.1, y: 0.2, w: 0.5 } });
    expect(again!.src).not.toBe(a.src);
    expect(db.rows[0]).toMatchObject({ categoryId: "cat-hair", sortOrder: 0, sourceFolder });
    expect([...store.files.keys()].some((k) => k.startsWith(folder))).toBe(false);
    expect(store.files.size).toBe(6);
    expect(await recropPhoto("org2", a.id, { x: 0, y: 0, w: 1 })).toBeNull();
  });

  it("frames one from before uncut copies were kept, from its largest size", async () => {
    const a = await addPhoto("org1", { kind: "cover" }, upload());
    store.files.delete(`${db.rows[0].sourceFolder}/${db.rows[0].sourceWidth}.webp`);
    Object.assign(db.rows[0], { sourceFolder: null, sourceWidth: null, crop: null });
    const again = await recropPhoto("org1", a.id, { x: 0, y: 0, w: 1 });
    expect(again!.original).not.toBe(again!.src);
    expect(db.rows[0].sourceFolder).toBeTruthy();
    expect(store.files.size).toBe(db.rows[0].widths.length + 1);
  });

  it("gives the uncut copy only to whoever may frame it, and never to the pages", async () => {
    await addPhoto("org1", { kind: "cover" }, upload());
    await addPhoto("org1", { kind: "team", technicianId: "tech-1" }, upload());
    expect(JSON.stringify(await salonPhotos("org1"))).not.toMatch(/original|crop/);
    const staff = await settingsPhotos("org1", (p) => p.technicianId === "tech-1");
    expect(staff.cover).not.toHaveProperty("original");
    expect(staff.team["tech-1"]).toHaveProperty("original");
  });
});
