// «Наш склад» in the page's address (stage 9): the filters applied, the order, the page and the product whose card is
// open, so a link opens the same list. The form holds its fields as typed; what goes to the API is read here. Pure.
import {
  LINK_FILTERS, type LinkFilter, OWN_PRODUCT_ORDERS, type OwnProductChange, type OwnProductCard, type OwnProductOrder,
  type OwnProductsQuery,
} from "./assortment-api";
import { wholeIn, wordsOf } from "./catalog-query";

// The API's bounds (src/own-products/request.ts)
export const MAX_ASSORTMENT_TEXT_CHARS = 100;
export const MAX_ASSORTMENT_WORDS = 5;
export const MAX_DESCRIPTION_CHARS = 2_000;
const MAX_CATEGORY_CHARS = 100;
const MAX_PAGE = 1_000;
const MAX_ID = 2_147_483_647;

export interface AssortmentForm {
  text: string;
  // A group or a category of the shared list; null: all
  category: string | null;
  links: LinkFilter | null;
  isArchivedShown: boolean;
}

export interface AssortmentState {
  form: AssortmentForm;
  order: OwnProductOrder;
  page: number;
  // The product whose card is open
  productId: number | null;
}

export const EMPTY_ASSORTMENT_FORM: AssortmentForm = { text: "", category: null, links: null, isArchivedShown: false };
export const EMPTY_ASSORTMENT_STATE: AssortmentState = { form: EMPTY_ASSORTMENT_FORM, order: "newest", page: 1, productId: null };

const KEYS = { text: "q", category: "cat", links: "links", archive: "archive", order: "order", page: "page", product: "product" } as const;

function oneOf<T extends string>(values: readonly T[], value: string | null): T | null {
  return values.find((each) => each === value) ?? null;
}

// What the address says; a value it cannot read is the default, never an error
export function assortmentStateOf(params: URLSearchParams): AssortmentState {
  return {
    form: {
      text: (params.get(KEYS.text) ?? "").slice(0, MAX_ASSORTMENT_TEXT_CHARS),
      category: params.get(KEYS.category) || null,
      links: oneOf(LINK_FILTERS, params.get(KEYS.links)),
      isArchivedShown: params.get(KEYS.archive) === "1",
    },
    order: oneOf(OWN_PRODUCT_ORDERS, params.get(KEYS.order)) ?? "newest",
    page: wholeIn(params.get(KEYS.page), 1, MAX_PAGE) ?? 1,
    productId: wholeIn(params.get(KEYS.product), 1, MAX_ID),
  };
}

// Only what differs from the default goes in, so the plain page has a plain address
export function assortmentParamsOf(state: AssortmentState): URLSearchParams {
  const params = new URLSearchParams();
  const { text, category, links, isArchivedShown } = state.form;
  if (text.trim()) params.set(KEYS.text, text.trim());
  if (category) params.set(KEYS.category, category);
  if (links) params.set(KEYS.links, links);
  if (isArchivedShown) params.set(KEYS.archive, "1");
  if (state.order !== "newest") params.set(KEYS.order, state.order);
  if (state.page > 1) params.set(KEYS.page, String(state.page));
  if (state.productId !== null) params.set(KEYS.product, String(state.productId));
  return params;
}

export function isTextInvalid(text: string): boolean {
  return wordsOf(text).length > MAX_ASSORTMENT_WORDS;
}

// As the catalogue's body: a field the API would refuse (an address typed by hand) is left out, the form still shows it
export function assortmentQueryOf(state: AssortmentState): OwnProductsQuery {
  const { text, category, links, isArchivedShown } = state.form;
  return {
    text: isTextInvalid(text) ? undefined : text.trim() || undefined,
    category: category && category.length <= MAX_CATEGORY_CHARS ? category : undefined, links: links ?? undefined,
    isArchivedShown: isArchivedShown || undefined, order: state.order, page: state.page,
  };
}

export function hasAssortmentFilters(form: AssortmentForm): boolean {
  return Boolean(form.text.trim() || form.category || form.links || form.isArchivedShown);
}

// The list's address with this product's card open
export function withProduct(listSearch: string, productId: number): string {
  const params = new URLSearchParams(listSearch);
  params.set(KEYS.product, String(productId));
  return `?${params.toString()}`;
}

// The catalogue's address with this model's card open, whoever's it is (src/core/catalog-query.ts)
export function catalogHrefOf(modelId: number): string {
  return `/catalog?${new URLSearchParams({ scope: "all", model: String(modelId) }).toString()}`;
}

// The edit form's fields as typed
export interface ProductFields {
  name: string;
  code: string;
  description: string;
  category: string | null;
  coverModelId: number | null;
}

export function fieldsOf(card: OwnProductCard): ProductFields {
  return {
    name: card.name, code: card.code ?? "", description: card.description ?? "", category: card.category?.code ?? null,
    coverModelId: card.chosenCoverModelId,
  };
}

// Only the fields changed: a field another person changed meanwhile and this one left stays theirs. The server tidies
// spaces as it stores them, so a field compared tidied is not sent for spaces alone.
export function changeOf(card: OwnProductCard, fields: ProductFields): OwnProductChange {
  const tidy = (value: string) => value.replaceAll(/\s+/g, " ").trim();
  const was = fieldsOf(card);
  const change: OwnProductChange = {};
  if (tidy(fields.name) !== tidy(was.name)) change.name = fields.name;
  if (tidy(fields.code) !== tidy(was.code)) change.code = fields.code;
  if (fields.description.trim() !== was.description.trim()) change.description = fields.description;
  if (fields.category !== was.category) change.category = fields.category;
  if (fields.coverModelId !== was.coverModelId) change.coverModelId = fields.coverModelId;
  return change;
}
