// The suppliers' catalogue (src/catalog/routes.ts, docs/integrations.md, «Каталог»): the shapes copied from
// src/catalog/store.ts and request.ts rather than imported. No paid call: a page is a few reads of the database.
import {
  call, JSON_HEADERS, type OfferKind, type PriceTerms, type ResultVariant, type SearchFilters, type SourceKind, type SourceScope,
  type TextLanguage,
} from "./api";

const CATALOG_TIMEOUT_MS = 20_000;

export const CATALOG_ORDERS = ["code", "price-asc", "price-desc", "stock-desc", "newest"] as const;
export type CatalogOrder = (typeof CATALOG_ORDERS)[number];

export interface CatalogSource {
  code: string;
  name: string;
  kind: SourceKind;
}

export interface CatalogBody {
  filters?: SearchFilters;
  text?: string;
  price?: { min?: number; max?: number };
  offers?: OfferKind[];
  isInactiveShown?: boolean;
  scope?: SourceScope;
  order: CatalogOrder;
  page: number;
}

export interface CatalogPhoto {
  url: string;
  thumbUrl: string | null;
}

export interface CatalogItem {
  modelId: number;
  source: CatalogSource;
  code: string;
  // German where the source gives it, as SearchResult's; the languages absent from a server of before it
  name: string | null;
  category: string[];
  textLanguage?: TextLanguage;
  categoryLanguage?: TextLanguage;
  isActive: boolean;
  photo: CatalogPhoto | null;
  variants: number;
  // The lowest primary price of an active variant
  price: { amount: string; currency: string; minQuantity: number } | null;
  // The fresh stock of the active variants together; null: none known
  stock: number | null;
  offers: OfferKind[];
}

export interface CatalogPage {
  total: number;
  page: number;
  pageSize: number;
  items: CatalogItem[];
}

export interface CatalogModelPhoto extends CatalogPhoto {
  id: number | null;
  urlLarge: string | null;
}

export interface CatalogModel {
  modelId: number;
  source: CatalogSource;
  code: string;
  // German where the source gives it, as SearchResult's; the languages absent from a server of before it
  name: string | null;
  description: string | null;
  material: string | null;
  textLanguage?: TextLanguage;
  categoryLanguage?: TextLanguage;
  brand: string | null;
  dimensions: string | null;
  weightGrams: string | null;
  countryOfOrigin: string | null;
  category: string[];
  printTechniques: string[];
  isActive: boolean;
  firstSeenAt: string;
  deactivatedAt: string | null;
  pageUrl: string | null;
  // A competitor's product: ISO, when the collection service last saw its page
  collectedAt: string | null;
  photos: CatalogModelPhoto[];
  variants: ResultVariant[];
}

export function fetchCatalogPage(body: CatalogBody, signal: AbortSignal): Promise<CatalogPage> {
  return call<CatalogPage>("/api/catalog", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  }, CATALOG_TIMEOUT_MS, ["items"], signal);
}

export function fetchCatalogModel(modelId: number, signal: AbortSignal): Promise<CatalogModel> {
  return call<CatalogModel>(`/api/catalog/models/${modelId}`, {}, CATALOG_TIMEOUT_MS, ["photos", "variants"], signal);
}

// The products matched by code or EAN (src/catalog/matches.ts): a supplier's model has the competitors' offers, a competitor's
// product the suppliers' models
export interface MatchedModel {
  modelId: number;
  source: { code: string; name: string };
  code: string;
  name: string | null;
}

export interface CompetitorOffer extends MatchedModel {
  pageUrl: string | null;
  price: { amount: string; currency: string; minQuantity: number } | null;
  priceTerms: PriceTerms | null;
  // ISO: when the collection service last saw the competitor's page
  collectedAt: string | null;
}

export interface ModelMatches {
  competitors: CompetitorOffer[];
  suppliers: MatchedModel[];
}

export function fetchModelMatches(modelId: number, signal: AbortSignal): Promise<ModelMatches> {
  return call<ModelMatches>(`/api/catalog/models/${modelId}/matches`, {}, CATALOG_TIMEOUT_MS, ["competitors", "suppliers"], signal);
}
