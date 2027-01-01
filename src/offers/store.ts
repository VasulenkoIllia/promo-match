// The offers of an order (stage 10, step 3, docs/integrations.md, «Пропозиції»; owner's decisions 2026-12-31). What an offer
// says of a product is edited with the order and goes into every next one; an offer given is a row that never changes, its
// PDF in it. A preview is the same PDF with no number.
import { shownText } from "../catalog/shown-texts.js";
import { dayAfter, dayOf, today } from "../documents/days.js";
import { takeNumber } from "../documents/numbering.js";
import { type Seller, SELLER_SELECT } from "../documents/parties.js";
import { mapSettled } from "../embeddings/batch.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { OrderCard, OrderItem } from "../orders/card.js";
import { OrderNotFound } from "../orders/errors.js";
import type { OrderItemParams } from "../orders/request.js";
import { holdOrder, readOrder } from "../orders/store.js";
import { thumbUrl } from "../photos/thumbs.js";
import { PROFILE_PHOTO_PATH } from "../profile/store.js";
import { FAILED_PHOTO_LAST } from "../search/store.js";
import {
  type CatalogueTexts, defaultTexts, type ItemTexts, type Missing, missingOf, offerContent, shownTexts,
} from "./content.js";
import { OfferConflict, OfferNotFound } from "./errors.js";
import { renderOffer } from "./pdf.js";
import type { PictureReader } from "./pictures.js";
import { MAX_PHOTOS, OFFER_TEXTS, type OfferTerms, type OfferText, type PhotoChoice, type TextChange } from "./request.js";

type Tx = Prisma.TransactionClient;

const SETTINGS_ID = 1;
// Of the catalogue, offered for one product: some have over a hundred
const MAX_CHOICES = 60;
const PICTURES_AT_ONCE = 4;
// Under the CHECK of offer.pdf with the texts and the fonts
const MAX_PICTURES_BYTES = 24 * 1024 * 1024;
// Of one order on screen; more than anyone gives
const MAX_OFFERS = 100;
// The PDF is drawn inside it, 50 products at the most
const ISSUE_TIMEOUT_MS = 30_000;

export interface CataloguePhoto {
  photoId: number;
  url: string;
  thumbUrl: string | null;
}

// Of the catalogue, or the user's own by the id it got
export type ChosenPhoto = CataloguePhoto | { ownId: number; url: string; thumbUrl: null };

export interface OfferDraftItem {
  itemId: number;
  // As the order has it
  name: string;
  // As the next offer says them
  texts: ItemTexts;
  // Those the user changed
  changed: OfferText[];
  // The main one first
  photos: ChosenPhoto[];
  // The supplier's, the variant's own first; empty for a product with no supplier
  choices: CataloguePhoto[];
}

// The next offer of an order, as it would go out now
export interface OfferDraft {
  orderId: number;
  // When the order or its client changed last: what the preview and the offer are asked for with
  version: string;
  // YYYY-MM-DD, both. validUntil: as the offer before it, unless that day is over
  issuedOn: string;
  validUntil: string;
  productionTime: string | null;
  manager: { name: string | null; photoUrl: string | null };
  // What there is no offer without
  missing: Missing[];
  // Whether it ends with the sum of the whole order (src/orders/card.ts, sumOf)
  hasSum: boolean;
  items: OfferDraftItem[];
}

export interface OfferHead {
  id: number;
  number: string;
  issuedOn: string;
  validUntil: string;
  // null: it names no sum, as a product is offered for several quantities
  gross: string | null;
}

export interface OfferFile {
  number: string;
  pdf: Buffer;
}

// Each below: OrderNotFound for the order, OfferNotFound for what it names. A change answers with the draft after it
export interface OffersService {
  draft(orderId: number, userId: number): Promise<OfferDraft>;
  changeTexts(at: OrderItemParams, change: TextChange, userId: number): Promise<OfferDraft>;
  choosePhotos(at: OrderItemParams, photos: PhotoChoice[], userId: number): Promise<OfferDraft>;
  // jpeg: of makeOwnPhoto (pictures.ts). OfferConflict: the product has MAX_PHOTOS
  addPhoto(at: OrderItemParams, jpeg: Buffer, userId: number): Promise<OfferDraft>;
  ownPhoto(at: OrderItemParams, id: number): Promise<Buffer | null>;
  // OfferConflict: something is missing, the order is not of this version, a photo did not come
  preview(orderId: number, terms: OfferTerms, version: string, userId: number): Promise<Buffer>;
  issue(orderId: number, terms: OfferTerms, version: string, userId: number): Promise<OfferHead>;
  // The newest first
  offers(orderId: number): Promise<OfferHead[]>;
  file(offerId: number): Promise<OfferFile | null>;
}

export interface OfferLog {
  warn(fields: object, message: string): void;
}

const ownPhotoUrl = (orderId: number, itemId: number, id: number): string => `/api/orders/${orderId}/offer/items/${itemId}/photos/${id}.jpg`;

interface CatalogueRow extends CatalogueTexts {
  itemId: number;
}

function readCatalogue(db: Tx, orderId: number): Promise<CatalogueRow[]> {
  return db.$queryRaw<CatalogueRow[]>`
    SELECT i.id AS "itemId", CASE WHEN m.id IS NULL THEN o.description ELSE ${shownText("m.description")} END AS description,
      ${shownText("m.material")} AS material, m.dimensions, m.volume_ml AS "volumeMl", m.weight_grams AS "weightGrams"
    FROM client_order_item i LEFT JOIN variant v ON v.id = i.variant_id LEFT JOIN product_model m ON m.id = v.model_id
    LEFT JOIN own_product o ON o.id = i.own_product_id WHERE i.order_id = ${orderId}`;
}

interface ChoiceRow {
  itemId: number;
  id: number;
  url: string;
  thumbSha256: string | null;
}

// The order's own photo first, though the supplier may have taken it off by now, then the variant's, then its model's
function readChoices(db: Tx, orderId: number): Promise<ChoiceRow[]> {
  return db.$queryRaw<ChoiceRow[]>`
    SELECT i.id AS "itemId", photo.id, photo.url, photo.thumb_sha256 AS "thumbSha256"
    FROM client_order_item i JOIN variant v ON v.id = i.variant_id CROSS JOIN LATERAL (
      SELECT p.id, p.url, p.thumb_sha256, row_number() OVER (ORDER BY p.url IS NOT DISTINCT FROM i.photo_url DESC, ${FAILED_PHOTO_LAST},
        pv.variant_id IS NULL, pv.position, p.position, p.id) AS place
      FROM photo p LEFT JOIN photo_variant pv ON pv.photo_id = p.id AND pv.variant_id = v.id
      WHERE p.model_id = v.model_id AND (p.is_active OR p.url IS NOT DISTINCT FROM i.photo_url)
      ORDER BY place LIMIT ${MAX_CHOICES}) photo
    WHERE i.order_id = ${orderId} ORDER BY i.id, photo.place`;
}

interface PhotoRow {
  itemId: number;
  id: number;
  photo: { id: number; url: string; thumbSha256: string | null } | null;
}

interface ItemSource {
  item: OrderItem;
  texts: ItemTexts;
  changed: OfferText[];
  // The main one first
  photos: PhotoRow[];
  choices: ChoiceRow[];
}

interface Source {
  order: OrderCard;
  version: string;
  seller: Seller;
  defaults: { offerValidDays: number; productionTime: string | null };
  manager: { name: string | null; photoSha256: string | null };
  items: ItemSource[];
}

const TEXT_SELECT = { itemId: true, title: true, description: true, features: true, printNote: true, link: true, arePhotosChosen: true } as const;
const NO_CATALOGUE: CatalogueTexts = { description: null, material: null, dimensions: null, volumeMl: null, weightGrams: null };

// Until the user chooses, the photo the order has; the variant's first where the supplier's catalogue has that one no more
const orderPhoto = ({ id }: OrderItem, [first]: ChoiceRow[]): PhotoRow[] => (first ? [{ itemId: id, id: 0, photo: first }] : []);

async function readSource(db: Tx, orderId: number, userId: number): Promise<Source> {
  // Before the order: a client changed in between leaves an old version, which gives no offer, beside the new address
  const row = await db.clientOrder.findUnique({ where: { id: orderId }, select: { client: { select: { updatedAt: true } } } });
  const order = await readOrder(db, orderId);
  const where = { item: { orderId } };
  // One after another: a transaction has one connection
  const settings = await db.documentSettings.findUniqueOrThrow({
    where: { id: SETTINGS_ID }, select: { ...SELLER_SELECT, offerValidDays: true, productionTime: true },
  });
  const profile = await db.userProfile.findUnique({ where: { userId }, select: { name: true, photoSha256: true } });
  const catalogue = await readCatalogue(db, orderId);
  const choices = await readChoices(db, orderId);
  const texts = await db.offerItemText.findMany({ where, select: TEXT_SELECT });
  const photos = await db.offerItemPhoto.findMany({
    where, orderBy: [{ position: "asc" }, { id: "asc" }], select: { itemId: true, id: true, photo: { select: { id: true, url: true, thumbSha256: true } } },
  });
  const { offerValidDays, productionTime, ...seller } = settings;
  const version = new Date(Math.max(Date.parse(order.updatedAt), row?.client.updatedAt.getTime() ?? 0)).toISOString();
  return {
    order, version, seller, defaults: { offerValidDays, productionTime }, manager: { name: profile?.name ?? null, photoSha256: profile?.photoSha256 ?? null },
    items: order.items.map((item) => {
      const changed = texts.find(({ itemId }) => itemId === item.id) ?? null;
      const own = choices.filter(({ itemId }) => itemId === item.id);
      return {
        item, choices: own, changed: OFFER_TEXTS.filter((key) => changed !== null && changed[key] !== null),
        texts: shownTexts(defaultTexts(item, catalogue.find(({ itemId }) => itemId === item.id) ?? NO_CATALOGUE), changed),
        photos: changed?.arePhotosChosen ? photos.filter(({ itemId }) => itemId === item.id) : orderPhoto(item, own),
      };
    }),
  };
}

const cataloguePhoto = ({ id, url, thumbSha256 }: { id: number; url: string; thumbSha256: string | null }): CataloguePhoto =>
  ({ photoId: id, url, thumbUrl: thumbUrl(thumbSha256) });

// lastUntil: the last day of the offer before this one; null: this is the first
function draftOf({ order, version, seller, defaults, manager, items }: Source, lastUntil: string | null): OfferDraft {
  const issuedOn = today();
  return {
    orderId: order.id, version, issuedOn,
    validUntil: lastUntil !== null && lastUntil >= issuedOn ? lastUntil : dayAfter(issuedOn, defaults.offerValidDays),
    productionTime: defaults.productionTime,
    manager: { name: manager.name, photoUrl: manager.photoSha256 === null ? null : `${PROFILE_PHOTO_PATH}${manager.photoSha256}.jpg` },
    missing: missingOf(order, seller, manager.name), hasSum: order.sum !== null,
    items: items.map(({ item, texts, changed, photos, choices }) => ({
      itemId: item.id, name: item.name, texts, changed, choices: choices.map(cataloguePhoto),
      photos: photos.map(({ id, photo }) => (photo ? cataloguePhoto(photo) : { ownId: id, url: ownPhotoUrl(order.id, item.id, id), thumbUrl: null })),
    })),
  };
}

interface Pictures {
  portrait: Buffer | null;
  // Of each product in the order's order
  pictures: Buffer[][];
}

// Whatever does not come stops the offer: the client would get one without the photo the user has chosen
async function loadPictures(db: PrismaClient, { items }: Source, userId: number, read: PictureReader, log: OfferLog): Promise<Pictures> {
  const wanted = items.flatMap(({ item, photos }) => photos.map((row) => ({ item, row })));
  let bytes = 0;
  // As they come: an order may have hundreds of photos, too many to hold before they are counted
  const counted = (jpeg: Buffer): Buffer => {
    bytes += jpeg.length;
    if (bytes > MAX_PICTURES_BYTES) throw new OfferConflict("size", "take out some of the photos");
    return jpeg;
  };
  const loaded = await mapSettled(wanted, PICTURES_AT_ONCE, async ({ item, row }) => {
    if (row.photo) {
      const answer = await read(row.photo);
      if ("jpeg" in answer) return counted(answer.jpeg);
      log.warn({ photoId: row.photo.id, reason: answer.reason }, "offer photo not read");
    } else {
      const own = await db.offerItemPhoto.findUnique({ where: { id: row.id }, select: { jpeg: true } });
      if (own?.jpeg) return counted(Buffer.from(own.jpeg));
    }
    throw new OfferConflict("photo", item.name);
  });
  const jpegs = loaded.map((result) => {
    // The rest did not start after the first failure
    if (result?.status === "fulfilled") return result.value;
    const failed = loaded.find((each) => each?.status === "rejected");
    throw failed?.status === "rejected" ? failed.reason : new Error("an offer photo was not read");
  });
  const profile = await db.userProfile.findUnique({ where: { userId }, select: { photo: true } });
  let next = 0;
  return {
    portrait: profile?.photo ? Buffer.from(profile.photo) : null,
    pictures: items.map(({ photos }) => jpegs.slice(next, next += photos.length)),
  };
}

const CHANGED = "read the order again";

// Something missing first: the user has to see to it whatever the order's version
function checkReady({ order, version: current, seller, manager }: Source, version: string): string {
  const missing = missingOf(order, seller, manager.name);
  if (missing.length || manager.name === null) throw new OfferConflict("missing", missing.join(", "));
  if (Date.parse(current) !== Date.parse(version)) throw new OfferConflict("changed", CHANGED);
  return manager.name;
}

const contentOf = ({ order, seller, items }: Source, manager: string, { productionTime }: OfferTerms) =>
  offerContent({ order, seller, manager, productionTime, texts: new Map(items.map(({ item, texts }) => [item.id, texts])) });

function headOf(id: number, number: string, { issuedOn, validUntil }: OfferTerms, gross: string | null): OfferHead {
  return { id, number, issuedOn, validUntil, gross };
}

const saveText = (tx: Tx, itemId: number, data: TextChange & { arePhotosChosen?: boolean }) =>
  tx.offerItemText.upsert({ where: { itemId }, create: { itemId, ...data }, update: data, select: { itemId: true } });

const itemOf = async (tx: Tx, { orderId, itemId }: OrderItemParams, userId: number): Promise<ItemSource> => {
  const found = (await readSource(tx, orderId, userId)).items.find(({ item }) => item.id === itemId);
  if (!found) throw new OfferNotFound("no such product in the order");
  return found;
};

async function choosePhotos(tx: Tx, at: OrderItemParams, chosen: PhotoChoice[], userId: number): Promise<void> {
  const { itemId } = at;
  const { choices, photos } = await itemOf(tx, at, userId);
  // One chosen before stays the user's choice though the supplier has taken it off since
  const catalogue = new Set([...choices.map(({ id }) => id), ...photos.flatMap(({ photo }) => photo?.id ?? [])]);
  const own = await tx.offerItemPhoto.findMany({ where: { itemId, photoId: null }, select: { id: true } });
  const isKnown = ({ photoId, ownId }: PhotoChoice) => (photoId === undefined ? own.some(({ id }) => id === ownId) : catalogue.has(photoId));
  if (!chosen.every(isKnown)) throw new OfferNotFound("no such photo of the product");
  // The user's own not chosen any more goes for good: it is nowhere else
  await tx.offerItemPhoto.deleteMany({ where: { itemId, id: { notIn: chosen.flatMap(({ ownId }) => ownId ?? []) } } });
  for (const [position, { photoId, ownId }] of chosen.entries()) {
    if (photoId === undefined) await tx.offerItemPhoto.update({ where: { id: ownId }, data: { position }, select: { id: true } });
    else await tx.offerItemPhoto.create({ data: { itemId, position, photoId }, select: { id: true } });
  }
  await saveText(tx, itemId, { arePhotosChosen: true });
}

async function addPhoto(tx: Tx, at: OrderItemParams, jpeg: Buffer, userId: number): Promise<void> {
  const { itemId } = at;
  const { photos } = await itemOf(tx, at, userId);
  if (photos.length >= MAX_PHOTOS) throw new OfferConflict("photos-full", `at most ${MAX_PHOTOS}`);
  // The order's photo, shown until now without being chosen, stays the main one
  const [shown] = photos;
  if (shown?.id === 0 && shown.photo) await tx.offerItemPhoto.create({ data: { itemId, position: 0, photoId: shown.photo.id }, select: { id: true } });
  await tx.offerItemPhoto.create({ data: { itemId, position: photos.length, jpeg: new Uint8Array(jpeg) }, select: { id: true } });
  await saveText(tx, itemId, { arePhotosChosen: true });
}

export function createOffersService(db: PrismaClient, readPicture: PictureReader, log: OfferLog): OffersService {
  const draft = async (orderId: number, userId: number) => {
    const last = await db.offer.findFirst({ where: { orderId }, orderBy: { id: "desc" }, select: { validUntil: true } });
    return draftOf(await readSource(db, orderId, userId), last && dayOf(last.validUntil));
  };

  // One change of an order at a time, as src/orders/store.ts has it; the order's version moves on
  async function change(at: OrderItemParams, userId: number, work: (tx: Tx) => Promise<void>): Promise<OfferDraft> {
    await db.$transaction(async (tx) => {
      await holdOrder(tx, at.orderId);
      if (!await tx.clientOrderItem.count({ where: { id: at.itemId, orderId: at.orderId } })) throw new OfferNotFound("no such product in the order");
      await work(tx);
    });
    return draft(at.orderId, userId);
  }

  return {
    draft,
    changeTexts: (at, texts, userId) => change(at, userId, async (tx) => { await saveText(tx, at.itemId, texts); }),
    choosePhotos: (at, photos, userId) => change(at, userId, (tx) => choosePhotos(tx, at, photos, userId)),
    addPhoto: (at, jpeg, userId) => change(at, userId, (tx) => addPhoto(tx, at, jpeg, userId)),

    async ownPhoto({ orderId, itemId }, id) {
      const row = await db.offerItemPhoto.findFirst({ where: { id, itemId, item: { orderId } }, select: { jpeg: true } });
      return row?.jpeg ? Buffer.from(row.jpeg) : null;
    },

    async preview(orderId, terms, version, userId) {
      const source = await readSource(db, orderId, userId);
      const manager = checkReady(source, version);
      const pictures = await loadPictures(db, source, userId, readPicture, log);
      return renderOffer({ number: null, ...terms, content: contentOf(source, manager, terms), ...pictures });
    },

    async issue(orderId, terms, version, userId) {
      const seen = await readSource(db, orderId, userId);
      checkReady(seen, version);
      // Before the transaction: a supplier's server may be slow. The version holds the choice of the photos
      const pictures = await loadPictures(db, seen, userId, readPicture, log);
      return db.$transaction(async (tx) => {
        // The client too: its name and address stay those the version is of until the offer is written
        await tx.$queryRaw`
          SELECT o.id FROM client_order o JOIN client c ON c.id = o.client_id WHERE o.id = ${orderId} FOR UPDATE OF o FOR SHARE OF c`;
        const source = await readSource(tx, orderId, userId);
        const manager = checkReady(source, version);
        // Marks the order changed: the same request sent twice has an old version the second time, and gives no second offer
        await holdOrder(tx, orderId);
        const number = await takeNumber(tx, "offer");
        const content = contentOf(source, manager, terms);
        const pdf = await renderOffer({ number, ...terms, content, ...pictures });
        const { id } = await tx.offer.create({
          data: {
            orderId, number, issuedOn: new Date(terms.issuedOn), validUntil: new Date(terms.validUntil),
            content: content as unknown as Prisma.InputJsonObject, pdf: new Uint8Array(pdf),
          },
          select: { id: true },
        });
        return headOf(id, number, terms, content.sum?.gross ?? null);
      }, { timeout: ISSUE_TIMEOUT_MS });
    },

    async offers(orderId) {
      if (!await db.clientOrder.count({ where: { id: orderId } })) throw new OrderNotFound("no such order");
      return db.$queryRaw<OfferHead[]>`
        SELECT id, number, to_char(issued_on, 'YYYY-MM-DD') AS "issuedOn", to_char(valid_until, 'YYYY-MM-DD') AS "validUntil",
          content #>> '{sum,gross}' AS gross
        FROM offer WHERE order_id = ${orderId} ORDER BY id DESC LIMIT ${MAX_OFFERS}`;
    },

    async file(offerId) {
      const row = await db.offer.findUnique({ where: { id: offerId }, select: { number: true, pdf: true } });
      return row && { number: row.number, pdf: Buffer.from(row.pdf) };
    },
  };
}
