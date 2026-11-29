// The suppliers' catalogue (src/catalog/routes.ts, docs/integrations.md, «Каталог»): the shapes copied from
// src/catalog/store.ts and request.ts rather than imported. No paid call: a page is a few reads of the database.
import { call, JSON_HEADERS, type OfferKind, type ResultVariant, type SearchFilters } from "./api";

const CATALOG_TIMEOUT_MS = 20_000;

export const CATALOG_ORDERS = ["code", "price-asc", "price-desc", "stock-desc", "newest"] as const;
export type CatalogOrder = (typeof CATALOG_ORDERS)[number];

export interface CatalogBody {
  filters?: SearchFilters;
  text?: string;
  price?: { min?: number; max?: number };
  offers?: OfferKind[];
  isInactiveShown?: boolean;
  order: CatalogOrder;
  page: number;
}

export interface CatalogPhoto {
  url: string;
  thumbUrl: string | null;
}

export interface CatalogItem {
  modelId: number;
  source: { code: string; name: string };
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
  source: { code: string; name: string };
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
