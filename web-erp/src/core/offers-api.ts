// The offers of an order, stage 10 (src/offers/routes.ts, docs/integrations.md, «Пропозиції»): the shapes copied from
// src/offers/store.ts, content.ts and request.ts rather than imported. Money is text, and every sum is the server's.
import { call, callForFile, JSON_HEADERS } from "./api";

const OFFERS_TIMEOUT_MS = 20_000;
// The photos may come from the suppliers first
const PDF_TIMEOUT_MS = 90_000;

export const OFFER_TEXTS = ["title", "description", "features", "printNote", "link"] as const;
export type OfferText = (typeof OFFER_TEXTS)[number];
// The API's bounds
export const OFFER_TEXT_CHARS: Record<OfferText, number> = { title: 200, description: 4_000, features: 2_000, printNote: 1_000, link: 500 };
export const MAX_OFFER_PHOTOS = 6;
export const OWN_PHOTO_SIDE_PX = 1_200;
export const MAX_PRODUCTION_TIME_CHARS = 200;
export const MAX_VALID_DAYS = 365;

export interface CataloguePhoto {
  photoId: number;
  url: string;
  thumbUrl: string | null;
}

// Of the catalogue, or added by the user
export type ChosenPhoto = CataloguePhoto | { ownId: number; url: string; thumbUrl: null };
export type PhotoChoice = { photoId: number } | { ownId: number };

export interface OfferDraftItem {
  itemId: number;
  // As the order has it
  name: string;
  // As the next offer says them; null: none
  texts: Record<OfferText, string | null>;
  // Those the user changed
  changed: OfferText[];
  // The main one first
  photos: ChosenPhoto[];
  // The supplier's; empty for a product with no supplier
  choices: CataloguePhoto[];
}

// What a document of an order does not go out without: the last three are an invoice's alone
export const MISSING = ["no-items", "no-price", "no-seller", "no-manager", "no-address", "no-tax-number", "no-iban"] as const;
export type Missing = (typeof MISSING)[number];

export interface OfferDraft {
  orderId: number;
  // The order as this draft has seen it, given back with the offer
  version: string;
  // YYYY-MM-DD, both
  issuedOn: string;
  validUntil: string;
  productionTime: string | null;
  manager: { name: string | null; photoUrl: string | null };
  missing: Missing[];
  hasSum: boolean;
  items: OfferDraftItem[];
}

export interface OfferHead {
  id: number;
  number: string;
  issuedOn: string;
  validUntil: string;
  // null: it names no sum
  gross: string | null;
}

export interface OfferTerms {
  validUntil: string;
  productionTime: string | null;
  version: string;
}

const orderUrl = (orderId: number) => `/api/orders/${orderId}`;
const itemUrl = (orderId: number, itemId: number) => `${orderUrl(orderId)}/offer/items/${itemId}`;
const json = (method: "POST" | "PUT" | "PATCH", body: object): RequestInit => ({ method, headers: JSON_HEADERS, body: JSON.stringify(body) });

export const fetchOfferDraft = (orderId: number, signal: AbortSignal) =>
  call<OfferDraft>(`${orderUrl(orderId)}/offer`, {}, OFFERS_TIMEOUT_MS, ["items", "missing"], signal);

// null: as the order or the catalogue has it; "": none
export const changeOfferText = (orderId: number, itemId: number, key: OfferText, text: string | null) =>
  call<OfferDraft>(itemUrl(orderId, itemId), json("PATCH", { [key]: text }), OFFERS_TIMEOUT_MS, ["items", "missing"]);

export const chooseOfferPhotos = (orderId: number, itemId: number, photos: PhotoChoice[]) =>
  call<OfferDraft>(`${itemUrl(orderId, itemId)}/photos`, json("PUT", { photos }), OFFERS_TIMEOUT_MS, ["items", "missing"]);

// image: a data URL of a JPEG
export const addOfferPhoto = (orderId: number, itemId: number, image: string) =>
  call<OfferDraft>(`${itemUrl(orderId, itemId)}/photos`, json("POST", { image }), OFFERS_TIMEOUT_MS, ["items", "missing"]);

export const previewOffer = (orderId: number, terms: OfferTerms) =>
  callForFile(`${orderUrl(orderId)}/offer/preview`, json("POST", terms), PDF_TIMEOUT_MS);

export const giveOffer = (orderId: number, terms: OfferTerms) =>
  call<{ offer: OfferHead }>(`${orderUrl(orderId)}/offers`, json("POST", terms), PDF_TIMEOUT_MS, []);

export const fetchOffers = (orderId: number, signal: AbortSignal) =>
  call<{ offers: OfferHead[] }>(`${orderUrl(orderId)}/offers`, {}, OFFERS_TIMEOUT_MS, ["offers"], signal);

export const offerPdfUrl = (offerId: number): string => `/api/offers/${offerId}/pdf`;
