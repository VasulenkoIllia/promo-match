import sharp from "sharp";
import { describe, expect, it, vi } from "vitest";
import { dayAfter } from "../documents/days.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { OfferConflict, OfferNotFound } from "./errors.js";
import { orderRow, quantity, SECRETS, SELLER } from "./offer-fixture.js";
import type { PictureAnswer } from "./pictures.js";
import type { OfferTerms } from "./request.js";
import { createOffersService } from "./store.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const jpeg = await sharp({ create: { width: 40, height: 40, channels: 3, background: "red" } }).jpeg().toBuffer();
const TERMS: OfferTerms = { issuedOn: "2026-12-31", validUntil: "2027-01-14", productionTime: null };
const VERSION = "2026-12-31T11:00:00.000Z";
const AT = { orderId: 12, itemId: 1 };
const PHOTO = { id: 70, url: "https://geheimlieferant.test/tasse.jpg", thumbSha256: null };

interface Row {
  id: number;
  itemId: number;
  position: number;
  photoId: number | null;
}

interface Options {
  sellerName?: string | null;
  managerName?: string | null;
  isPriced?: boolean;
  // The photos chosen before
  photos?: Row[];
  picture?: () => Promise<PictureAnswer>;
  clientUpdatedAt?: Date;
}

// Order 12 with product 1, whose supplier has photos 70 and 71; the series of the offers is at 1000
function fake({ sellerName = SELLER.name, managerName = "Erika Beispiel", isPriced = true, photos = [], picture, clientUpdatedAt = new Date("2026-12-31T09:00:00Z") }: Options = {}) {
  const order = orderRow([quantity(5, 100, isPriced ? {} : { markupPercent: null })]);
  const state = { nextNumber: 1000, offers: [] as Record<string, unknown>[], photos: [...photos], arePhotosChosen: photos.length > 0, texts: {} as object };
  const db = {
    $queryRaw: (strings: TemplateStringsArray) => {
      const sql = strings.join("");
      if (sql.includes("CROSS JOIN LATERAL")) return Promise.resolve([{ itemId: 1, ...PHOTO }, { itemId: 1, id: 71, url: "https://geheimlieferant.test/2.jpg", thumbSha256: null }]);
      if (sql.includes("weight_grams")) return Promise.resolve([{ itemId: 1, description: "Tasse aus Keramik.", material: null, dimensions: null, volumeMl: null, weightGrams: null }]);
      return Promise.resolve([]);
    },
    $transaction: (work: (tx: unknown) => Promise<unknown>) => work(db),
    clientOrder: {
      findUnique: () => Promise.resolve({ ...order, client: { ...order.client, updatedAt: clientUpdatedAt } }),
      updateMany: () => {
        order.updatedAt = new Date(order.updatedAt.getTime() + 1);
        return Promise.resolve({ count: 1 });
      },
    },
    clientOrderItem: { count: ({ where }: { where: { id: number } }) => Promise.resolve(where.id === 1 ? 1 : 0) },
    documentSettings: { findUniqueOrThrow: () => Promise.resolve({ ...SELLER, name: sellerName, offerValidDays: 14, productionTime: null }) },
    userProfile: { findUnique: () => Promise.resolve({ name: managerName, photoSha256: null, photo: null }) },
    offerItemText: {
      findMany: () => Promise.resolve([{
        itemId: 1, title: null, description: null, features: null, printNote: null, link: null, arePhotosChosen: state.arePhotosChosen, ...state.texts,
      }]),
      upsert: ({ update }: { update: { arePhotosChosen?: boolean } }) => {
        state.arePhotosChosen = update.arePhotosChosen ?? state.arePhotosChosen;
        state.texts = { ...state.texts, ...update };
        return Promise.resolve({ itemId: 1 });
      },
    },
    offerItemPhoto: {
      findMany: ({ where }: { where: { photoId?: null } }) => Promise.resolve(state.photos.filter(({ photoId }) => !("photoId" in where) || photoId === null)
        .sort((left, right) => left.position - right.position)
        .map((row) => ({ ...row, photo: row.photoId === null ? null : { ...PHOTO, id: row.photoId, url: `https://geheimlieferant.test/${row.photoId}.jpg` } }))),
      findUnique: () => Promise.resolve({ jpeg }),
      create: ({ data }: { data: Omit<Row, "id"> }) => {
        state.photos.push({ ...data, photoId: data.photoId ?? null, id: 100 + state.photos.length });
        return Promise.resolve({ id: 1 });
      },
      update: ({ where, data }: { where: { id: number }; data: { position: number } }) => {
        state.photos = state.photos.map((row) => (row.id === where.id ? { ...row, ...data } : row));
        return Promise.resolve({ id: where.id });
      },
      deleteMany: ({ where }: { where: { id: { notIn: number[] } } }) => {
        state.photos = state.photos.filter(({ id }) => where.id.notIn.includes(id));
        return Promise.resolve({ count: 0 });
      },
    },
    numbering: {
      update: () => {
        state.nextNumber += 1;
        return Promise.resolve({ prefix: "AN-", nextNumber: state.nextNumber });
      },
    },
    offer: {
      findFirst: () => Promise.resolve(state.offers.at(-1) ?? null),
      create: ({ data }: { data: Record<string, unknown> }) => {
        state.offers.push(data);
        return Promise.resolve({ id: state.offers.length });
      },
    },
  };
  const read = vi.fn(picture ?? (() => Promise.resolve({ jpeg })));
  const warn = vi.fn();
  return { state, order, read, warn, service: createOffersService(db as unknown as PrismaClient, read, { warn }) };
}

const conflict = (reason: string) => expect.objectContaining({ name: "OfferConflict", reason }) as OfferConflict;

describe("issue", () => {
  it("gives the next number to the offer it writes, with nothing of our costs in it", async () => {
    const { service, state } = fake();
    // Cost 944.43 with 33.33 % on it is 12.59 a piece; 1259.00 less 3 % is 1221.23, and 19 % on top
    expect(await service.issue(12, TERMS, VERSION, 1)).toEqual({ id: 1, number: "AN-1000", issuedOn: "2026-12-31", validUntil: "2027-01-14", gross: "1453.26" });
    const [offer] = state.offers;
    expect(offer).toMatchObject({ orderId: 12, number: "AN-1000", issuedOn: new Date("2026-12-31"), validUntil: new Date("2027-01-14") });
    expect(Buffer.from(offer?.pdf as Uint8Array).subarray(0, 5).toString()).toBe("%PDF-");
    const content = JSON.stringify(offer?.content);
    expect(content).toContain("Tasse aus Keramik.");
    for (const secret of SECRETS) expect(content).not.toContain(secret);
    expect(content.toLowerCase()).not.toContain("geheimlieferant");
  });

  it("leaves the number to the offer: a preview takes none and changes nothing", async () => {
    const { service, state, order } = fake();
    expect((await service.preview(12, TERMS, VERSION, 1)).subarray(0, 5).toString()).toBe("%PDF-");
    expect([state.offers.length, state.nextNumber, order.updatedAt.toISOString()]).toEqual([0, 1000, VERSION]);
  });

  it("gives no second offer to the same request sent again", async () => {
    const { service, state } = fake();
    await service.issue(12, TERMS, VERSION, 1);
    await expect(service.issue(12, TERMS, VERSION, 1)).rejects.toEqual(conflict("changed"));
    expect([state.offers.length, state.nextNumber]).toEqual([1, 1001]);
  });

  it("is of the client as the user has seen it, and takes no number for one changed since", async () => {
    const { service, state } = fake({ clientUpdatedAt: new Date("2026-12-31T12:00:00Z") });
    await expect(service.issue(12, TERMS, VERSION, 1)).rejects.toEqual(conflict("changed"));
    expect(state.nextNumber).toBe(1000);
    const { version } = await service.draft(12, 1);
    expect(version).toBe("2026-12-31T12:00:00.000Z");
    expect((await service.issue(12, TERMS, version, 1)).number).toBe("AN-1000");
  });

  it("takes no number for photos too large together", async () => {
    const large = Buffer.alloc(9 * 1024 * 1024, 1);
    const chosen = [70, 71, 72].map((photoId, position) => ({ id: position + 1, itemId: 1, position, photoId }));
    const { service, state } = fake({ photos: chosen, picture: () => Promise.resolve({ jpeg: large }) });
    await expect(service.issue(12, TERMS, VERSION, 1)).rejects.toEqual(conflict("size"));
    expect([state.offers.length, state.nextNumber]).toEqual([0, 1000]);
  });

  it("takes no number while something is missing, without asking for the photos", async () => {
    for (const options of [{ sellerName: null }, { managerName: null }, { isPriced: false }]) {
      const { service, state, read } = fake(options);
      await expect(service.issue(12, TERMS, VERSION, 1)).rejects.toEqual(conflict("missing"));
      expect([state.offers.length, state.nextNumber, read.mock.calls.length]).toEqual([0, 1000, 0]);
    }
  });

  it("takes no number when a photo does not come, and logs why without the client", async () => {
    const { service, state, warn } = fake({ picture: () => Promise.resolve({ reason: "HTTP 503" }) });
    await expect(service.issue(12, TERMS, VERSION, 1)).rejects.toThrow("photo: Tasse");
    expect([state.offers.length, state.nextNumber]).toEqual([0, 1000]);
    expect(warn.mock.calls).toEqual([[{ photoId: 70, reason: "HTTP 503" }, "offer photo not read"]]);
  });

  it("takes no number for an order changed while its photos were on their way", async () => {
    const made = fake({ picture: () => {
      made.order.updatedAt = new Date("2026-12-31T11:05:00Z");
      return Promise.resolve({ jpeg });
    } });
    await expect(made.service.issue(12, TERMS, VERSION, 1)).rejects.toEqual(conflict("changed"));
    expect([made.state.offers.length, made.state.nextNumber]).toEqual([0, 1000]);
  });
});

describe("the last day of the next offer", () => {
  const given = async (validUntil?: string) => {
    const { service } = fake();
    if (validUntil !== undefined) await service.issue(12, { ...TERMS, validUntil }, VERSION, 1);
    return service.draft(12, 1);
  };

  it("is that of the offer before it, until that day is over", async () => {
    const { issuedOn, validUntil } = await given();
    expect(validUntil).toBe(dayAfter(issuedOn, 14));
    for (const ahead of [0, 30]) expect((await given(dayAfter(issuedOn, ahead))).validUntil).toBe(dayAfter(issuedOn, ahead));
    expect((await given(dayAfter(issuedOn, -1))).validUntil).toBe(validUntil);
  });
});

describe("the photos of a product", () => {
  it("are the order's own until the user chooses", async () => {
    const { service } = fake();
    expect((await service.draft(12, 1)).items[0]?.photos).toEqual([{ photoId: 70, url: PHOTO.url, thumbUrl: null }]);
  });

  it("keep the order's own as the main one when the user adds theirs", async () => {
    const { service, state } = fake();
    await service.addPhoto(AT, jpeg, 1);
    expect(state.photos).toMatchObject([{ position: 0, photoId: 70 }, { position: 1, photoId: null }]);
  });

  it("may be none", async () => {
    const { service } = fake();
    expect((await service.choosePhotos(AT, [], 1)).items[0]?.photos).toEqual([]);
  });

  it("take the order chosen, and drop the user's own left out", async () => {
    const own = (id: number, position: number): Row => ({ id, itemId: 1, position, photoId: null });
    const { service, state } = fake({ photos: [own(1, 0), own(2, 1)] });
    await service.choosePhotos(AT, [{ photoId: 71 }, { ownId: 2 }], 1);
    expect(state.photos.map(({ id, position, photoId }) => (photoId === null ? { id, position } : { photoId, position }))).toEqual(
      expect.arrayContaining([{ photoId: 71, position: 0 }, { id: 2, position: 1 }]));
    expect(state.photos).toHaveLength(2);
  });

  it("keep one the supplier has taken off since it was chosen", async () => {
    const { service, state } = fake({ photos: [{ id: 1, itemId: 1, position: 0, photoId: 99 }] });
    await service.choosePhotos(AT, [{ photoId: 70 }, { photoId: 99 }], 1);
    expect(state.photos).toMatchObject([{ position: 0, photoId: 70 }, { position: 1, photoId: 99 }]);
  });

  it("are of this product only, and no more than an offer takes", async () => {
    const { service, state } = fake({ photos: Array.from({ length: 6 }, (_, id) => ({ id: id + 1, itemId: 1, position: id, photoId: null })) });
    await expect(service.choosePhotos(AT, [{ photoId: 999 }], 1)).rejects.toThrow(OfferNotFound);
    await expect(service.choosePhotos(AT, [{ ownId: 999 }], 1)).rejects.toThrow(OfferNotFound);
    await expect(service.addPhoto(AT, jpeg, 1)).rejects.toEqual(conflict("photos-full"));
    await expect(service.addPhoto({ orderId: 12, itemId: 2 }, jpeg, 1)).rejects.toThrow(OfferNotFound);
    expect(state.photos).toHaveLength(6);
  });
});
