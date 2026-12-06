// The catalogue's state in the page's address (decision 2026-11-29): whose models (2026-11-30), the filters applied,
// the order, the page, the view and the model whose card is open, so a link (a supplier's card, a colleague) opens the same list. The form holds
// its fields as typed; what goes to the API is read from them here. Pure.
import { type CategoryFilter, OFFER_KINDS, type OfferKind, SOURCE_SCOPES, type SourceScope } from "./api";
import { CATALOG_ORDERS, type CatalogBody, type CatalogOrder } from "./catalog-api";
import { apiFilters, type FilterState, parseMinStock } from "./format";
import { pathKey } from "./supplier-categories";

export type CatalogView = "grid" | "table";
// The API's bounds (src/catalog/request.ts)
export const MAX_CATALOG_TEXT_CHARS = 100;
export const MAX_CATALOG_WORDS = 5;
const MAX_PAGE = 1_000;
// The API's model id is a Postgres integer
const MAX_MODEL_ID = 2_147_483_647;
const MAX_PRICE = 1_000_000;
const PRICE = /^\d+(?:[.,]\d{1,4})?$/;
const WHOLE = /^\d+$/;

export interface CatalogForm {
  sources: string[];
  // Nodes of the one chosen supplier's own tree
  supplierCategories: CategoryFilter[];
  sharedCategories: string[];
  minStock: string;
  text: string;
  priceMin: string;
  priceMax: string;
  offers: OfferKind[];
  isInactiveShown: boolean;
}

export interface CatalogState {
  scope: SourceScope;
  form: CatalogForm;
  order: CatalogOrder;
  page: number;
  view: CatalogView;
  // The model whose card is open
  modelId: number | null;
}

export const EMPTY_CATALOG_FORM: CatalogForm = {
  sources: [], supplierCategories: [], sharedCategories: [], minStock: "", text: "", priceMin: "", priceMax: "", offers: [],
  isInactiveShown: false,
};

// A plain catalogue: the first page of the suppliers' active models by code, as cards
export const EMPTY_CATALOG_STATE: CatalogState = {
  scope: "suppliers", form: EMPTY_CATALOG_FORM, order: "code", page: 1, view: "grid", modelId: null,
};

const KEYS = {
  scope: "scope", source: "source", category: "cat", shared: "shared", stock: "stock", text: "q", priceMin: "pmin", priceMax: "pmax",
  offer: "offer", inactive: "inactive", order: "order", page: "page", view: "view", model: "model",
} as const;

export function wholeIn(value: string | null, min: number, max: number): number | null {
  if (value === null || !WHOLE.test(value)) return null;
  const number = Number(value);
  return number >= min && number <= max ? number : null;
}

// A path of the address: a JSON array of names; anything else is left out
function categoryOf(value: string, source: string | undefined): CategoryFilter[] {
  if (!source) return [];
  try {
    const path: unknown = JSON.parse(value);
    return Array.isArray(path) && path.length && path.every((name) => typeof name === "string" && name)
      ? [{ source, path: path as string[] }] : [];
  } catch {
    return [];
  }
}

// What the address says; a value it cannot read is the default, never an error
export function catalogStateOf(params: URLSearchParams): CatalogState {
  const sources = [...new Set(params.getAll(KEYS.source).filter(Boolean))];
  const only = sources.length === 1 ? sources[0] : undefined;
  const order = params.get(KEYS.order);
  const scope = params.get(KEYS.scope);
  return {
    scope: (SOURCE_SCOPES as readonly string[]).includes(scope ?? "") ? scope as SourceScope : "suppliers",
    form: {
      sources,
      supplierCategories: params.getAll(KEYS.category).flatMap((value) => categoryOf(value, only)),
      sharedCategories: [...new Set(params.getAll(KEYS.shared).filter(Boolean))],
      minStock: params.get(KEYS.stock) ?? "",
      text: (params.get(KEYS.text) ?? "").slice(0, MAX_CATALOG_TEXT_CHARS),
      priceMin: params.get(KEYS.priceMin) ?? "",
      priceMax: params.get(KEYS.priceMax) ?? "",
      offers: OFFER_KINDS.filter((offer) => params.getAll(KEYS.offer).includes(offer)),
      isInactiveShown: params.get(KEYS.inactive) === "1",
    },
    order: (CATALOG_ORDERS as readonly string[]).includes(order ?? "") ? order as CatalogOrder : "code",
    page: wholeIn(params.get(KEYS.page), 1, MAX_PAGE) ?? 1,
    view: params.get(KEYS.view) === "table" ? "table" : "grid",
    modelId: wholeIn(params.get(KEYS.model), 1, MAX_MODEL_ID),
  };
}

// The address of the list with one model's card open: the list's own address and the model last, as catalogParamsOf
// writes it, so a card's link is built once per list
export function withModel(listSearch: string, modelId: number): string {
  const params = new URLSearchParams(listSearch);
  params.set(KEYS.model, String(modelId));
  return `?${params.toString()}`;
}

// The address of a state: the defaults are left out, so a plain catalogue is /catalog
export function catalogParamsOf({ scope, form, order, page, view, modelId }: CatalogState): URLSearchParams {
  const params = new URLSearchParams();
  if (scope !== "suppliers") params.set(KEYS.scope, scope);
  for (const source of form.sources) params.append(KEYS.source, source);
  for (const category of form.supplierCategories) params.append(KEYS.category, pathKey(category.path));
  for (const code of form.sharedCategories) params.append(KEYS.shared, code);
  const texts: [string, string][] = [
    [KEYS.stock, form.minStock.trim()], [KEYS.text, form.text.trim()], [KEYS.priceMin, form.priceMin.trim()],
    [KEYS.priceMax, form.priceMax.trim()],
  ];
  for (const [key, value] of texts) if (value) params.set(key, value);
  for (const offer of form.offers) params.append(KEYS.offer, offer);
  if (form.isInactiveShown) params.set(KEYS.inactive, "1");
  if (order !== "code") params.set(KEYS.order, order);
  if (page > 1) params.set(KEYS.page, String(page));
  if (view !== "grid") params.set(KEYS.view, view);
  if (modelId !== null) params.set(KEYS.model, String(modelId));
  return params;
}

// A price field: empty is no bound; a comma reads as the decimal point
export function parsePrice(value: string): number | undefined | "invalid" {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (!PRICE.test(trimmed)) return "invalid";
  const price = Number(trimmed.replace(",", "."));
  return price <= MAX_PRICE ? price : "invalid";
}

export type CatalogField = "text" | "minStock" | "priceMin" | "priceMax";

// The words of the text field, as the API counts them
export function wordsOf(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))];
}

// The fields the API would refuse, said beside each; a range upside down is the upper bound's
export function invalidFields(form: CatalogForm): CatalogField[] {
  const min = parsePrice(form.priceMin);
  const max = parsePrice(form.priceMax);
  const isUpsideDown = typeof min === "number" && typeof max === "number" && min > max;
  return [
    ...(wordsOf(form.text).length > MAX_CATALOG_WORDS ? ["text" as const] : []),
    ...(parseMinStock(form.minStock) === "invalid" ? ["minStock" as const] : []),
    ...(min === "invalid" ? ["priceMin" as const] : []),
    ...(max === "invalid" || isUpsideDown ? ["priceMax" as const] : []),
  ];
}

const bound = (value: number | undefined | "invalid") => (typeof value === "number" ? value : undefined);

// The body of POST /api/catalog; a field it cannot read (an address typed by hand) is left out
export function catalogBodyOf({ scope, form, order, page }: CatalogState): CatalogBody {
  // The catalogue sends its offers beside the filters (src/catalog/request.ts), which refuses them in the filters
  const filterState: FilterState = { ...form, offers: [], model: "", facts: {} };
  const minStock = parseMinStock(form.minStock);
  const filters = apiFilters(filterState, minStock === "invalid" ? undefined : minStock);
  const min = bound(parsePrice(form.priceMin));
  const max = bound(parsePrice(form.priceMax));
  const price = min !== undefined && max !== undefined && min > max ? {}
    : { ...(min === undefined ? {} : { min }), ...(max === undefined ? {} : { max }) };
  const text = wordsOf(form.text).length > MAX_CATALOG_WORDS ? "" : form.text.trim();
  return {
    ...(Object.keys(filters).length ? { filters } : {}),
    ...(text ? { text } : {}),
    ...(Object.keys(price).length ? { price } : {}),
    ...(form.offers.length ? { offers: form.offers } : {}),
    ...(form.isInactiveShown ? { isInactiveShown: true } : {}),
    ...(scope === "suppliers" ? {} : { scope }),
    order, page,
  };
}

// Whether any filter is set: an empty page then says nothing was found, not that the catalogue is empty
export function hasFilters(form: CatalogForm): boolean {
  return Boolean(form.sources.length || form.supplierCategories.length || form.sharedCategories.length
    || form.minStock.trim() || form.text.trim() || form.priceMin.trim() || form.priceMax.trim() || form.offers.length
    || form.isInactiveShown);
}
