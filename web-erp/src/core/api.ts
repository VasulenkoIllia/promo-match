// The search API of the server (src/search/routes.ts, docs/integrations.md, «Пошук»), its grades (src/grades/routes.ts,
// «Оцінки»), its own products API (src/own-products/routes.ts, «Наш склад») and its sign-in (src/auth/routes.ts,
// «Логін»; the users API is users-api.ts): the shapes the UI reads, copied from src/search/search.ts, results.ts, query-parse.ts, store.ts,
// src/grades/request.ts and src/own-products/store.ts rather than imported, since those modules load Node's types.
// Fields the UI does not show are left out.
import type { SearchSettings, SettingKey } from "./search-settings";
import type { Language } from "@/lib/i18n";

// A shared category's name by the interface's languages (src/categories/taxonomy.json); Ukrainian always
export type CategoryName = { uk: string } & Partial<Record<Exclude<Language, "uk">, string>>;

interface ModelOption {
  name: string;
  provider: string;
  isDefault: boolean;
  // false: the server has no key for it, a search answers 503
  isConfigured: boolean;
}

export const SOURCE_KINDS = ["supplier", "competitor"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

// Whose models the search and the catalogue read: the suppliers' by default (decisions 2026-11-30, src/search/scope.ts)
export const SOURCE_SCOPES = ["suppliers", "competitors", "all"] as const;
export type SourceScope = (typeof SOURCE_SCOPES)[number];
export const SCOPE_KINDS: Record<SourceScope, readonly SourceKind[]> = {
  suppliers: ["supplier"], competitors: ["competitor"], all: SOURCE_KINDS,
};

// What a competitor's price holds, by product (src/competitors/supplier-codes.ts, PRICE_TERMS)
export const PRICE_TERMS = [
  "page-quantity", "unprinted-net", "unprinted-print-required", "print-unknown-net", "printed-plus-setup", "printed-no-setup",
  "printed-net", "printed-extra-required", "all-in",
] as const;
export type PriceTerms = (typeof PRICE_TERMS)[number];

interface SourceOption {
  code: string;
  name: string;
  // The search and the catalogue list the sources of their scope
  kind: SourceKind;
  // false: the supplier gives no stock, so the minimum stock filter leaves out all its models
  hasStock: boolean;
}

interface SharedCategoryOption {
  code: string;
  name: CategoryName;
  // Active models of the suppliers and of the competitors; optionsOfKinds counts those of a scope in models
  models: number;
  competitorModels: number;
}

export interface SharedGroupOption extends SharedCategoryOption {
  categories: SharedCategoryOption[];
}

// A supplier's own English category path, with its active models
export interface CategoryOption {
  source: string;
  path: string[];
  models: number;
}

export interface SearchOptions {
  models: ModelOption[];
  sources: SourceOption[];
  categories: CategoryOption[];
  sharedCategories: SharedGroupOption[];
}

// The options of a scope: the sources of its kinds, and the shared categories counting their models
export function optionsOfKinds(options: SearchOptions, kinds: readonly SourceKind[]): SearchOptions {
  const counted = <Category extends SharedCategoryOption>(category: Category): Category => ({
    ...category,
    models: (kinds.includes("supplier") ? category.models : 0) + (kinds.includes("competitor") ? category.competitorModels : 0),
  });
  return {
    ...options,
    sources: options.sources.filter((source) => kinds.includes(source.kind)),
    sharedCategories: options.sharedCategories.map((group) => ({ ...counted(group), categories: group.categories.map(counted) })),
  };
}

// A prefix of a supplier's English category path: ["BAGS & BACKPACKS"] or ["BAGS & BACKPACKS", "backpacks"]
export interface CategoryFilter {
  source: string;
  path: string[];
}

// An empty list is refused by the API (400): a filter not wanted is left out
export interface SearchFilters {
  // Left out: the suppliers'
  scope?: SourceScope;
  sources?: string[];
  // A model passes when one of the paths is a prefix of its own
  categories?: CategoryFilter[];
  sharedCategories?: string[];
  minStock?: number;
  // At least one variant with one of these marks of its supplier, minStock on that same variant
  offers?: OfferKind[];
}

export interface SearchBody {
  text?: string;
  // Data URLs of JPEGs: photos of one product, each cropped on its own (app/search-form.ts, MAX_PHOTOS)
  images?: string[];
  model: string;
  // The settings a user changed for this search (search-settings.ts); left out, the server's defaults hold
  settings?: Partial<SearchSettings>;
  filters: SearchFilters;
  // «Лише точні збіги»: left out, no condition of the text is held
  exactConditions?: ExactConditions;
  limit: number;
}

// What the results are held to (src/search/exact.ts): every condition the text names, or those listed
export type ExactConditions = "all" | ConditionKey[];

export interface PriceRange {
  min: number | null;
  max: number | null;
  currency: string | null;
}

interface SuggestedFilters {
  sharedCategories: string[];
  colors: string[];
  materials: string[];
  price: PriceRange | null;
}

// What the query asks of one product
export interface Conditions {
  volumeMl: { min: number | null; max: number | null } | null;
  materials: string[];
  // Sides in centimetres, longest first
  sizeCm: { min: number[]; max: number[] } | null;
  // Absent from a server of before them
  printTechniques?: string[];
  sheets?: { min: number | null; max: number | null } | null;
  gsm?: { min: number | null; max: number | null } | null;
  // The price the text names in euros (src/search/price-condition.ts); absent from a server of before 2027-01-01
  priceEur?: { min: number | null; max: number | null } | null;
}

type ParseFailure = "not-configured" | "budget-spent" | "timed-out" | "rejected" | "provider-failed" | "refused"
  | "bad-answer";

export type QueryParse =
  // englishText null: the query names nothing of the product, its text went as it is
  | { status: "ok"; englishText: string | null; conditions: Conditions[]; suggestedFilters: SuggestedFilters }
  | { status: "unavailable"; reason: ParseFailure };

// Claude's check of the features of one product's first models (src/search/feature-check.ts): of those checked, fits
// have every feature asked and go first, against are another product or go against a feature and go last
export type FeatureCheck =
  | { status: "ok"; model: string; checked: number; fits: number; against: number }
  | { status: "unavailable"; model: string; reason: ParseFailure; message: string };

interface ResultPhoto {
  id: number | null;
  url: string;
  urlLarge: string | null;
  // The reduced copy on this server; null: none made yet, the screen shows url
  thumbUrl: string | null;
}

// A price as the API gives it (src/search/results.ts, ShownPrice). amount: numeric(12,4) as text, in the source's
// currency; minQuantity: from how many pieces it holds, over 1 where the price list starts at a larger lot (e.g. Macma)
export interface Price {
  amount: string;
  currency: string;
  minQuantity: number;
  // Of a competitor that gives a discount on an order placed online: the price less it, rounded to a cent by the server
  // (src/competitors/online-discount.ts); absent for any other
  online?: OnlinePrice;
}

export interface OnlinePrice {
  percent: number;
  amount: string;
}

export interface ResultVariant {
  sku: string;
  color: string | null;
  // The colour's plain groups (black, blue...) by the search's own rule (src/search/colors.ts); empty for a name the
  // rule does not know
  colorGroups: string[];
  size: string | null;
  // null: the supplier gave no stock, or the last import did not see it
  inStock: number | null;
  // date: YYYY-MM-DD
  nextArrival: { date: string | null; quantity: number | null } | null;
  // A supplier's is a purchase price
  price: Price | null;
  // The price's further steps from larger lots, ascending, in its currency; empty where it does not depend on the
  // quantity (core/quantity-price.ts)
  priceSteps: PriceStep[];
  // The supplier's promotion or sale mark; null: none or the supplier does not say
  offer: OfferKind | null;
  // The price without the supplier's promotion, from the price's lot and in its currency (Blue Collection, decision
  // 2026-12-07); absent from a server of before it, which may still answer while a deploy runs both copies
  regularPrice?: string | null;
  // On the screen only: the price as the search gave it, where a run size put its step's in price
  // (core/quantity-price.ts, withQuantityPrices)
  searchPrice?: ResultVariant["price"];
}

export type PriceStep = Pick<Price, "minQuantity" | "amount" | "online">;

export type OfferKind = "promotion" | "sale";
// In the screens' order: promotion first
export const OFFER_KINDS: readonly OfferKind[] = ["promotion", "sale"];

export type Match = "fits" | "unknown" | "against";

// One word per condition; null: the query does not ask that
export interface ConditionMatch {
  volumeMl: Match | null;
  materials: Match | null;
  sizeCm: Match | null;
  printTechniques: Match | null;
  sheets: Match | null;
  gsm: Match | null;
  // Absent from a server of before 2027-01-01
  priceEur?: Match | null;
}

export type ConditionKey = keyof ConditionMatch;

export type ConfidenceLevel = "high" | "medium" | "low";

// The language of a model's texts (src/catalog/shown-texts.ts)
export type TextLanguage = "de" | "en";

export interface SearchResult {
  rank: number;
  // The code the query named this model by, as written; null: found by its look or description
  matchedCode: string | null;
  // How many results that code named, this one too: over 1 when several products have the code; null without a code
  matchedCodeModels: number | null;
  // What the catalogue says of the conditions of the query's product that found it; null: that product has none, or
  // only a code found the model
  conditionMatch: ConditionMatch | null;
  // Of those that fit, the ones only near the number asked: 480 ml for "500 ml". Absent from a server of before it
  nearConditions?: ConditionKey[];
  // null: nothing was measured for such a search, as for a model other than the default
  confidence: { percent: number; level: ConfidenceLevel } | null;
  modelId: number;
  source: { code: string; name: string; kind: SourceKind };
  code: string;
  // The texts in German where the source gives it, English otherwise, whatever the interface language (owner's decision
  // 2026-12-08); textLanguage is the name's and categoryLanguage the path's, for the lang attribute, absent from a
  // server of before it
  name: string | null;
  // The source's own category path
  category: string[];
  textLanguage?: TextLanguage;
  categoryLanguage?: TextLanguage;
  // The model's page on its supplier's site, built by the site's rule: it may be gone; a competitor's own page. null:
  // none can be named.
  pageUrl: string | null;
  // A competitor's product: when the collection service last saw its page (ISO), and what its prices hold; null else
  collectedAt: string | null;
  priceTerms: PriceTerms | null;
  // The photos that matched, best first, or the model's cover when only its text did
  photos: ResultPhoto[];
  // By colour group (ResultVariant.colorGroups): the photo the card puts first when the order puts that colour first
  // (core/sort.ts, withOrderPhoto); a group absent shows the photos as they are. Absent from a server of before it, which
  // may still answer while a deploy runs both copies
  colorPhotos?: Partial<Record<string, ResultPhoto>>;
  variants: ResultVariant[];
  // Not shown: a grade sends it back, for the confidence percent to be measured on
  lists: Record<string, { rank: number; similarity: number }>;
}

export interface SearchResponse {
  // Kept nowhere by the server: the grades of this search come back with it
  searchId: string;
  model: string;
  // false: a list through the index stopped short or ran past its timeout and was left out, nearer models may be missing
  isComplete: boolean;
  // false: nothing in the catalogue is near the text; null: the search has nothing to say of it
  hasCloseMatch: boolean | null;
  // null: no list used the text
  queryParse: QueryParse | null;
  // The conditions of a text about one product, how many models confirm each and whether the results are held to it;
  // null: the text was not read or asks for several products. Numbers: null when the server could not count them in time.
  // Absent from a server of before it.
  exact?: ExactAnswer | null;
  tookMs: number;
  results: SearchResult[];
  // The settings it ran with, and those that differed from the defaults; absent from a server of before the settings,
  // which may still answer while a deploy runs both copies
  settings?: SearchSettings;
  changedSettings?: SettingKey[];
  // One per product of the query that was checked; empty with the setting off or nothing to check. Absent from a server
  // of before the check, as settings
  featureChecks?: FeatureCheck[];
}

export interface ExactAnswer {
  conditions: { key: ConditionKey; models: number | null; isHeld: boolean }[];
  // Of those held, or of all named while none is
  together: number | null;
  // In the categories of the results, the models left out only because the catalogue does not say
  hidden: number | null;
}

export type Grade = "exact" | "suitable" | "wrong";

export interface GradeBody {
  grade: Grade;
  // Left out: a search by photo alone
  text?: string;
  hasPhoto: boolean;
  model: string;
  filters: SearchFilters;
  rank: number;
  confidencePercent: number | null;
  lists: SearchResult["lists"];
  conditionMatch: ConditionMatch | null;
  matchedCode: string | null;
}

export type LinkType = "same" | "analog";

export interface OwnProduct {
  id: number;
  name: string;
  code: string | null;
}

export interface LinkedModel {
  modelId: number;
  type: LinkType;
  source: { code: string; name: string };
  code: string;
  name: string | null;
  // false: the last import no longer found the model
  isActive: boolean;
  photoUrl: string | null;
  photoThumbUrl: string | null;
}

export interface OwnProductEntry extends OwnProduct {
  links: LinkedModel[];
}

export interface OwnProductList {
  products: OwnProductEntry[];
  // false: more products or links than the list holds
  isComplete: boolean;
}

// A link as a result card shows it
export interface ModelLink {
  modelId: number;
  ownProductId: number;
  ownProductName: string;
  type: LinkType;
}

export interface NewOwnProduct {
  name: string;
  code: string;
}

// The server checks the role on every request of the users API; the UI only hides what a manager cannot open
export type Role = "admin" | "manager";

export interface SignedInUser {
  login: string;
  role: Role;
}

export type ApiFailure =
  | { kind: "network" }
  | { kind: "timeout" }
  // detail: the server's own message ({ error }), in English
  | { kind: "status"; status: number; detail: string | null }
  // A limit per user or per login: a 429 with Retry-After. The daily budget's 429 has none and comes as a status.
  | { kind: "limited"; retryAfterSeconds: number }
  | { kind: "bad-answer" };

export class ApiError extends Error {
  override name = "ApiError";

  constructor(readonly failure: ApiFailure) {
    super(failure.kind === "status" ? `HTTP ${failure.status}` : failure.kind);
  }
}

// Past the server's own deadline of a search (40 s, src/search/routes.ts) the request is given up
const SEARCH_TIMEOUT_MS = 45_000;
const OPTIONS_TIMEOUT_MS = 15_000;
const GRADE_TIMEOUT_MS = 15_000;
const OWN_PRODUCTS_TIMEOUT_MS = 15_000;
const AUTH_TIMEOUT_MS = 15_000;
export const JSON_HEADERS = { "content-type": "application/json" };
const TOO_MANY_REQUESTS = 429;

// The server answers every error as { error } (src/app.ts); a proxy's page has none
async function errorDetail(response: Response): Promise<string | null> {
  const body: unknown = await response.json().catch(() => null);
  return typeof body === "object" && body !== null && "error" in body && typeof body.error === "string"
    ? body.error : null;
}

async function failureOf(response: Response): Promise<ApiFailure> {
  const retryAfterSeconds = Number(response.headers.get("retry-after"));
  if (response.status === TOO_MANY_REQUESTS && retryAfterSeconds > 0) return { kind: "limited", retryAfterSeconds };
  return { kind: "status", status: response.status, detail: await errorDetail(response) };
}

// The lists the UI maps over are there: a server of another version would otherwise break the page, not the request
function hasLists(body: unknown, keys: string[]): boolean {
  return typeof body === "object" && body !== null
    && keys.every((key) => Array.isArray((body as Record<string, unknown>)[key]));
}

// The caller's own abort is passed on as it is; the rest becomes an ApiError
interface Answered {
  response: Response;
  // Throws: the caller's own error once it has given the call up, else what went wrong with it
  fail: (error: unknown, otherwise: ApiFailure) => never;
}

async function respond(url: string, init: RequestInit, timeoutMs: number, signal?: AbortSignal): Promise<Answered> {
  const timeout = AbortSignal.timeout(timeoutMs);
  const fail = (error: unknown, otherwise: ApiFailure): never => {
    if (signal?.aborted) throw error;
    throw new ApiError(timeout.aborted ? { kind: "timeout" } : otherwise);
  };
  let response: Response;
  try {
    response = await fetch(url, { ...init, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (error) {
    return fail(error, { kind: "network" });
  }
  if (!response.ok) return fail(signal?.reason, await failureOf(response));
  return { response, fail };
}

export async function call<T>(url: string, init: RequestInit, timeoutMs: number, lists: string[], signal?: AbortSignal):
  Promise<T> {
  const { response, fail } = await respond(url, init, timeoutMs, signal);
  let body: unknown;
  try {
    body = await response.json();
  } catch (error) {
    // A body cut short is the connection's failure; a body that is not JSON, the server's
    return fail(error, error instanceof SyntaxError ? { kind: "bad-answer" } : { kind: "network" });
  }
  if (!hasLists(body, lists)) throw new ApiError({ kind: "bad-answer" });
  return body as T;
}

// The same for an answer that is a file
export async function callForFile(url: string, init: RequestInit, timeoutMs: number): Promise<Blob> {
  const { response, fail } = await respond(url, init, timeoutMs);
  try {
    return await response.blob();
  } catch (error) {
    return fail(error, { kind: "network" });
  }
}

export function fetchSignedInUser(signal: AbortSignal): Promise<SignedInUser> {
  return call<SignedInUser>("/api/auth/me", {}, AUTH_TIMEOUT_MS, [], signal);
}

export function signIn(login: string, password: string): Promise<SignedInUser> {
  return call<SignedInUser>("/api/auth/login", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ login, password }),
  }, AUTH_TIMEOUT_MS, []);
}

export async function signOut(): Promise<void> {
  await call("/api/auth/logout", { method: "POST" }, AUTH_TIMEOUT_MS, []);
}

export function fetchOptions(signal: AbortSignal): Promise<SearchOptions> {
  return call<SearchOptions>("/api/search/options", {}, OPTIONS_TIMEOUT_MS,
    ["models", "sources", "categories", "sharedCategories"], signal);
}

export function search(body: SearchBody): Promise<SearchResponse> {
  return call<SearchResponse>("/api/search", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  }, SEARCH_TIMEOUT_MS, ["results"]);
}

export async function setGrade(searchId: string, modelId: number, body: GradeBody): Promise<void> {
  await call(`/api/search/grades/${searchId}/${modelId}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  }, GRADE_TIMEOUT_MS, []);
}

export async function removeGrade(searchId: string, modelId: number): Promise<void> {
  await call(`/api/search/grades/${searchId}/${modelId}`, { method: "DELETE" }, GRADE_TIMEOUT_MS, []);
}

export function fetchOwnProducts(signal: AbortSignal): Promise<OwnProductList> {
  return call<OwnProductList>("/api/own-products", {}, OWN_PRODUCTS_TIMEOUT_MS, ["products"], signal);
}

export function createOwnProduct(body: NewOwnProduct): Promise<OwnProduct> {
  return call<OwnProduct>("/api/own-products", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(body),
  }, OWN_PRODUCTS_TIMEOUT_MS, []);
}

export async function fetchModelLinks(modelIds: number[], signal: AbortSignal): Promise<ModelLink[]> {
  const query = new URLSearchParams(modelIds.map((id) => ["modelIds", String(id)]));
  const { links } = await call<{ links: ModelLink[] }>(`/api/own-products/links?${query.toString()}`, {},
    OWN_PRODUCTS_TIMEOUT_MS, ["links"], signal);
  return links;
}

export async function linkModel(ownProductId: number, modelId: number, type: LinkType): Promise<void> {
  await call(`/api/own-products/${ownProductId}/links/${modelId}`, {
    method: "PUT",
    headers: JSON_HEADERS,
    body: JSON.stringify({ type }),
  }, OWN_PRODUCTS_TIMEOUT_MS, []);
}

export async function unlinkModel(ownProductId: number, modelId: number): Promise<void> {
  await call(`/api/own-products/${ownProductId}/links/${modelId}`, { method: "DELETE" }, OWN_PRODUCTS_TIMEOUT_MS, []);
}
