// The suppliers' catalogue (src/catalog/routes.ts, docs/integrations.md, «Каталог»): the shapes copied from
// src/catalog/store.ts and request.ts rather than imported. No paid call: a page is a few reads of the database.
import {
  call, JSON_HEADERS, type OfferKind, type Price, type PriceTerms, type ResultVariant, type SearchFilters, type SourceKind, type SourceScope,
  type TextLanguage,
} from "./api";
import type { NoPrice, RunPrice } from "./comparisons-api";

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
  price: Price | null;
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

export interface DailyStep extends RunPrice {
  quantity: number;
}

// A competitor's price of the nightly import by quantity (src/catalog/daily-price.ts)
export interface DailyPrice {
  priceTerms: PriceTerms | null;
  isDeliveryIncluded: boolean;
  // Only the quantities below have a price; false: each holds up to the next one
  isOwnSteps: boolean;
  // The quantities among the steps or above them that have no price; null: none such, or isOwnSteps tells which
  limit: Extract<NoPrice, { kind: "maximum" | "increment" }> | null;
  // Ascending, at least one
  steps: DailyStep[];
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
  // null: a competitor's product without a price, or a supplier's model; absent from a server of before it
  dailyPrice?: DailyPrice | null;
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

// The products matched by code, EAN or hand (src/catalog/matches.ts): a supplier's model has the competitors' offers, a
// competitor's product the suppliers' models
export interface MatchedModel {
  modelId: number;
  source: { code: string; name: string };
  code: string;
  name: string | null;
}

export interface PairedModel extends MatchedModel {
  // A person put the pair: neither the code nor the EAN on the competitor's page gives it
  isManual: boolean;
}

export interface CompetitorOffer extends PairedModel {
  pageUrl: string | null;
  price: Price | null;
  priceTerms: PriceTerms | null;
  // ISO: when the collection service last saw the competitor's page
  collectedAt: string | null;
}

export interface ModelMatches {
  competitors: CompetitorOffer[];
  suppliers: PairedModel[];
  // Of either side: the pairs a person took off, the last one first
  removed: MatchedModel[];
}

const MATCH_LISTS = ["competitors", "suppliers", "removed"];

export function fetchModelMatches(modelId: number, signal: AbortSignal): Promise<ModelMatches> {
  return call<ModelMatches>(`/api/catalog/models/${modelId}/matches`, {}, CATALOG_TIMEOUT_MS, MATCH_LISTS, signal);
}

// A person's word that the two are the same product, or are not, for everyone; the matches of the first after it
export function decideMatch(modelId: number, matchedModelId: number, isSame: boolean): Promise<ModelMatches> {
  return call<ModelMatches>(`/api/catalog/models/${modelId}/matches/${matchedModelId}`, {
    method: "PUT", headers: JSON_HEADERS, body: JSON.stringify({ isSame }),
  }, CATALOG_TIMEOUT_MS, MATCH_LISTS);
}
