// The suppliers' catalogue (src/catalog/routes.ts, docs/integrations.md, «Каталог»): the shapes copied from
// src/catalog/store.ts and request.ts rather than imported. No paid call: a page is a few reads of the database.
import { call, JSON_HEADERS, type OfferKind, type ResultVariant, type SearchFilters, type SourceKind } from "./api";

const CATALOG_TIMEOUT_MS = 20_000;

export const CATALOG_ORDERS = ["code", "price-asc", "price-desc", "stock-desc", "newest"] as const;
export type CatalogOrder = (typeof CATALOG_ORDERS)[number];
// Whose models: the suppliers' by default (decision 2026-11-30)
export const CATALOG_SCOPES = ["suppliers", "competitors", "all"] as const;
export type CatalogScope = (typeof CATALOG_SCOPES)[number];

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
  scope?: CatalogScope;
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
  name: string | null;
  category: string[];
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
  name: string | null;
  description: string | null;
  material: string | null;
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

// The products matched by code (src/catalog/matches.ts): a supplier's model has the competitors' offers, a competitor's
// product the suppliers' models
export interface MatchedModel {
  modelId: number;
  source: { code: string; name: string };
  code: string;
  name: string | null;
}

// competitor-a's price for the quantity its page opens with; competitor-b's smallest quantity, without printing and VAT
export type PriceTerms = "page-quantity" | "unprinted-net";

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
