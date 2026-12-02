// «Наш склад», stage 9 (src/own-products/routes.ts, docs/integrations.md, «Наш склад»): the shapes copied from
// src/own-products/assortment.ts and request.ts rather than imported. No paid call: a few reads of the database.
import { call, JSON_HEADERS, type LinkType, type PriceTerms } from "./api";
import type { CatalogItem, CatalogPhoto } from "./catalog-api";

const ASSORTMENT_TIMEOUT_MS = 20_000;

export const OWN_PRODUCT_ORDERS = ["newest", "name"] as const;
export type OwnProductOrder = (typeof OWN_PRODUCT_ORDERS)[number];
export const LINK_FILTERS = ["with", "without"] as const;
export type LinkFilter = (typeof LINK_FILTERS)[number];

export interface OwnCategory {
  code: string;
  name: string;
  groupName: string | null;
}

export interface OwnProductItem {
  id: number;
  name: string;
  code: string | null;
  category: OwnCategory | null;
  isArchived: boolean;
  cover: CatalogPhoto | null;
  links: { same: number; analog: number; suppliers: number; competitors: number };
}

export interface OwnProductsPage {
  total: number;
  page: number;
  pageSize: number;
  items: OwnProductItem[];
}

interface OfferFacts {
  // A competitor's price terms and when its page was seen (ISO); null for a supplier's model
  priceTerms: PriceTerms | null;
  collectedAt: string | null;
}

export interface LinkedItem extends CatalogItem, OfferFacts {
  type: LinkType;
  linkedAt: string;
}

export interface SuggestedItem extends CatalogItem, OfferFacts {
  type: LinkType;
  // The product's models the competitor's page names
  forModelIds: number[];
}

export interface OwnProductCard {
  id: number;
  name: string;
  code: string | null;
  description: string | null;
  category: OwnCategory | null;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
  // The model whose photo is the product's; null: no linked model has one
  coverModelId: number | null;
  // The one chosen; null: the rule's pick, the first linked «same» with a photo, else any linked model with one
  chosenCoverModelId: number | null;
  links: LinkedItem[];
  suggestions: SuggestedItem[];
  isComplete: boolean;
}

export interface OwnProductsQuery {
  text?: string;
  category?: string;
  links?: LinkFilter;
  isArchivedShown?: boolean;
  order?: OwnProductOrder;
  page?: number;
}

// The fields to change; null clears a field that may be empty
export interface OwnProductChange {
  name?: string;
  code?: string;
  description?: string;
  category?: string | null;
  coverModelId?: number | null;
  isArchived?: boolean;
}

export function fetchOwnProductsPage(query: OwnProductsQuery, signal: AbortSignal): Promise<OwnProductsPage> {
  const params = new URLSearchParams(Object.entries(query).filter(([, value]) => value !== undefined)
    .map(([key, value]) => [key, String(value)]));
  return call<OwnProductsPage>(`/api/own-products/page?${params.toString()}`, {}, ASSORTMENT_TIMEOUT_MS, ["items"], signal);
}

export function fetchOwnProductCard(id: number, signal: AbortSignal): Promise<OwnProductCard> {
  return call<OwnProductCard>(`/api/own-products/${id}`, {}, ASSORTMENT_TIMEOUT_MS, ["links", "suggestions"], signal);
}

export function changeOwnProduct(id: number, change: OwnProductChange): Promise<OwnProductCard> {
  return call<OwnProductCard>(`/api/own-products/${id}`, {
    method: "PATCH",
    headers: JSON_HEADERS,
    body: JSON.stringify(change),
  }, ASSORTMENT_TIMEOUT_MS, ["links", "suggestions"]);
}
