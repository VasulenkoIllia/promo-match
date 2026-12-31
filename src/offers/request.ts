// The input of the offers API (docs/integrations.md, «Пропозиції»): the JSON schemas of src/offers/routes.ts, then what
// they cannot check.
import { orderItemParamsSchema, type OrderItemParams } from "../orders/request.js";
import { tidiedText } from "../own-products/request.js";
import { OfferInputError } from "./errors.js";

const MAX_ID = 2_147_483_647;
// The main one and five more
export const MAX_PHOTOS = 6;
const MAX_PRODUCTION_TIME_CHARS = 200;
const MAX_VALID_DAYS = 365;
const DAY_MS = 86_400_000;
// The day of a document is that of the firm that gives it
const TIME_ZONE = "Europe/Berlin";
// Postgres text cannot hold it: the write would fail with a 500
const NO_NUL = "^[^\\u0000]*$";
const DATE = "^\\d{4}-\\d{2}-\\d{2}$";
const ID = { type: "integer", minimum: 1, maximum: MAX_ID } as const;

// As the migration client_offers bounds them
const TEXT_CHARS = { title: 200, description: 4_000, features: 2_000, printNote: 1_000, link: 500 } as const;
export type OfferText = keyof typeof TEXT_CHARS;
export const OFFER_TEXTS = Object.keys(TEXT_CHARS) as OfferText[];

export const offerPhotoParamsSchema = {
  type: "object", required: ["orderId", "itemId", "file"],
  properties: { ...orderItemParamsSchema.properties, file: { type: "string", pattern: "^[1-9]\\d{0,8}\\.jpg$" } },
} as const;

export interface OfferPhotoParams extends OrderItemParams {
  // <id>.jpg
  file: string;
}

export const offerParamsSchema = { type: "object", required: ["offerId"], properties: { offerId: ID } } as const;

export interface OfferParams {
  offerId: number;
}

export const changeTextBodySchema = {
  type: "object",
  additionalProperties: false,
  minProperties: 1,
  properties: Object.fromEntries(OFFER_TEXTS.map((key) => [key, { type: ["string", "null"], maxLength: TEXT_CHARS[key], pattern: NO_NUL }])),
};

// Those to change; null: as the order or the catalogue has it again, "": none
export type TextChange = Partial<Record<OfferText, string | null>>;

// As a browser opens it: "https:shop.test" and a line break inside pass the parser and would go out broken as typed
function webLinkOf(text: string): string {
  const url = URL.canParse(text) ? new URL(text) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) throw new OfferInputError("link: not the address of a page");
  if (url.href.length > TEXT_CHARS.link) throw new OfferInputError("link: too long");
  return url.href;
}

export function parseTextChange(body: TextChange): TextChange {
  const change: TextChange = {};
  for (const key of OFFER_TEXTS) {
    const text = body[key];
    if (text !== undefined) change[key] = text === null ? null : tidiedText(text) ?? "";
  }
  if (change.title === "") throw new OfferInputError("title: give the product a name");
  if (change.title?.includes("\n")) throw new OfferInputError("title: one line");
  if (change.link) change.link = webLinkOf(change.link);
  return change;
}

export const choosePhotosBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["photos"],
  properties: {
    photos: {
      type: "array", maxItems: MAX_PHOTOS, uniqueItems: true,
      items: { type: "object", additionalProperties: false, minProperties: 1, maxProperties: 1, properties: { photoId: ID, ownId: ID } },
    },
  },
} as const;

// One of the catalogue by the id of its photo, or one the user added by the id it got
export type PhotoChoice = { photoId: number; ownId?: undefined } | { ownId: number; photoId?: undefined };

// The screen sends a JPEG of at most OWN_PHOTO_SIDE a side (src/offers/pictures.ts), a few hundred kilobytes
export const PHOTO_BODY_LIMIT_BYTES = 4 * 1024 * 1024;

export const addPhotoBodySchema = {
  type: "object",
  additionalProperties: false,
  required: ["image"],
  properties: { image: { type: "string", pattern: "^data:image/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$" } },
} as const;

const TERMS = {
  // null is let through to parseTerms, which refuses it: Fastify would make it an empty text
  validUntil: { type: ["string", "null"], pattern: DATE },
  productionTime: { type: ["string", "null"], maxLength: MAX_PRODUCTION_TIME_CHARS, pattern: NO_NUL },
  // The order's updatedAt as the draft had it: an offer is of what the user has seen
  version: { type: "string", format: "date-time" },
};

export const offerBodySchema = {
  type: "object", additionalProperties: false, required: ["validUntil", "productionTime", "version"], properties: TERMS,
};

export interface OfferBody {
  // YYYY-MM-DD
  validUntil: string | null;
  productionTime: string | null;
  version: string;
}

export interface OfferTerms {
  // YYYY-MM-DD, both
  issuedOn: string;
  validUntil: string;
  productionTime: string | null;
}

// YYYY-MM-DD
export function today(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE }).format(now);
}

export function dayAfter(day: string, days: number): string {
  return new Date(Date.parse(day) + days * DAY_MS).toISOString().slice(0, 10);
}

// The 30th of February parses into March: a day is one that comes back as it was
const isDay = (text: string): boolean => !Number.isNaN(Date.parse(text)) && dayAfter(text, 0) === text;

export function parseTerms({ validUntil, productionTime }: OfferBody, today: string): OfferTerms {
  if (validUntil === null || !isDay(validUntil)) throw new OfferInputError("validUntil: not a date");
  if (validUntil < today) throw new OfferInputError("validUntil: in the past");
  if (validUntil > dayAfter(today, MAX_VALID_DAYS)) throw new OfferInputError(`validUntil: at most ${MAX_VALID_DAYS} days from today`);
  return { issuedOn: today, validUntil, productionTime: productionTime?.replaceAll(/\s+/g, " ").trim() || null };
}
