// The search form as data: what it sends and what a refusal says. The rules are the old screen's, its words in i18n
// (search, filters) put together when shown (core/words.ts); the photos come from the kit's field, so their encoding is given by the caller. Pure.
import { ApiError, type ExactConditions, type SearchBody, type SearchFilters, type SearchOptions, type SearchResponse } from "@/core/api";
import { apiFilters, type FilterState, MAX_MIN_STOCK, MAX_RESULTS, parseMinStock } from "@/core/format";
import { hasNoListFor, type SearchSettings } from "@/core/search-settings";
import { type ErrorText, errorTextFor, searchErrorText } from "@/core/text";
import type { Message } from "@/core/words";

// The API's bound for the text (src/search/request.ts)
export const MAX_TEXT_CHARS = 1_000;
// The API's bound for the photos of one search (src/search/request.ts, MAX_QUERY_IMAGES)
export const MAX_PHOTOS = 4;
// What a browser gives as the key code of a key an input method takes
const IME_KEY_CODE = 229;
const BAD_REQUEST = 400;

export const EMPTY_FILTERS: FilterState = {
  sources: [], supplierCategories: [], sharedCategories: [], minStock: "", offers: [], model: "",
};

// A search on screen and what it was made of: its suggestions apply to that form only
export interface ShownSearch<Photo> {
  // A new search draws new cards, rather than keeping the photo picked in a card of the last one
  id: number;
  response: SearchResponse;
  query: string;
  photos: readonly Photo[];
  categories: string[];
  // The conditions of its text it was asked to hold; undefined: none
  exactConditions: ExactConditions | undefined;
  // Its filters as they were sent: a grade keeps them
  filters: SearchFilters;
}

export type SearchState<Photo> =
  | { kind: "idle" }
  // The previous results stay on screen until the new ones come
  | { kind: "pending"; previous: ShownSearch<Photo> | null }
  | { kind: "done"; shown: ShownSearch<Photo> }
  // A failed search keeps the paid results of the one before under its error
  | { kind: "error"; error: ErrorText; previous: ShownSearch<Photo> | null };

// The search whose results are on screen in this state, if any
export function shownOf<Photo>(state: SearchState<Photo>): ShownSearch<Photo> | null {
  if (state.kind === "done") return state.shown;
  return state.kind === "idle" ? null : state.previous;
}

// The photos or the text changed since the search shown: what it says of its query is no longer about the form
export function isStaleSearch<Photo>(shown: ShownSearch<Photo>, query: string, photos: readonly Photo[]): boolean {
  return shown.query !== query.trim() || shown.photos !== photos;
}

// What the results area shows. A search is busy from the press on, its photos still being prepared too, while the state
// turns pending only once it is sent: from the press, a first search shows the loading rather than the hint or an old
// failure, and the results shown say on their status line that a new search runs (feedback 2026-12-02, item 7).
export type ResultsView = "idle" | "error" | "loading" | "results";

export function resultsViewOf<Photo>(state: SearchState<Photo>, isBusy: boolean): ResultsView {
  if (shownOf(state)) return "results";
  if (isBusy || state.kind === "pending") return "loading";
  return state.kind === "idle" ? "idle" : "error";
}

export interface SearchForm<Photo> {
  query: string;
  photos: readonly Photo[];
  filters: FilterState;
  // The conditions of the text to hold (exact-conditions.ts); undefined: none
  exactConditions?: ExactConditions;
  // The settings changed on the search screen only (core/useSearchSettings.ts, overrides)
  overrides: Partial<SearchSettings>;
}

// The default model when it has a key, or the first one with a key
export function initialModel(options: SearchOptions): string {
  const configured = options.models.filter((model) => model.isConfigured);
  return (configured.find((model) => model.isDefault) ?? configured[0])?.name ?? "";
}

interface QueryKey {
  key: string;
  shiftKey: boolean;
  isComposing: boolean;
  keyCode: number;
}

// Enter searches and Shift+Enter starts a new line (managers' test, 2026-11-23). A key that ends an IME composition is
// no search: Safari ends it before that keydown, which then says only keyCode 229. A held Enter is the caller's.
export function isSearchKey({ key, shiftKey, isComposing, keyCode }: QueryKey): boolean {
  return key === "Enter" && !shiftKey && !isComposing && keyCode !== IME_KEY_CODE;
}

interface PageKey extends QueryKey {
  repeat: boolean;
  defaultPrevented: boolean;
}

// Enter away from the text searches too, as the button: managers mostly search by photos alone and had to scroll down to
// the button (owner's request 2026-12-02). Where the focus may be is the page's (SearchPage.tsx); here, not a held Enter,
// nor one a component has already taken (the text field's own handler, a list).
export function isPageSearchKey(key: PageKey): boolean {
  return isSearchKey(key) && !key.repeat && !key.defaultPrevented;
}

// What the form lacks for a search, if anything: said at the press, before its photos are encoded, so a search that sends
// nothing shows no busy spinner over the results either
export function formIssue<Photo>(form: Pick<SearchForm<Photo>, "query" | "photos" | "filters">): Message | null {
  if (!form.query.trim() && !form.photos.length) return ({ t }) => t("search.needInput");
  if (!form.filters.model) return ({ t }) => t("search.noModel");
  return parseMinStock(form.filters.minStock) === "invalid" ? minStockInvalid : null;
}

// The text field takes no more than the bound, so a longer paste is cut: said as the field fills
export const isTextFull = (text: string): boolean => text.length >= MAX_TEXT_CHARS;

export const textCount = (text: string): Message => ({ t }) => (isTextFull(text)
  ? t("query.full", { max: MAX_TEXT_CHARS })
  : t("query.typed", { typed: text.length, max: MAX_TEXT_CHARS }));

export const minStockInvalid: Message = ({ t }) => t("filters.minStockInvalid", { max: MAX_MIN_STOCK });

// The body of a search from the form, or what is missing from it. encode: a photo in its frame as a data URL of a JPEG.
export async function searchBody<Photo>(
  form: SearchForm<Photo>, encode: (photo: Photo) => Promise<string>,
): Promise<SearchBody | Message> {
  const issue = formIssue(form);
  if (issue) return issue;
  const trimmed = form.query.trim();
  const minStock = parseMinStock(form.filters.minStock);
  // Said by formIssue already: this narrows the type only
  if (minStock === "invalid") return minStockInvalid;
  let images: string[];
  try {
    images = await Promise.all(form.photos.map(encode));
  } catch (error) {
    console.error(error);
    return ({ t }) => t("search.imageFailed");
  }
  return {
    ...(trimmed ? { text: trimmed } : {}),
    ...(images.length ? { images } : {}),
    model: form.filters.model,
    ...(Object.keys(form.overrides).length ? { settings: form.overrides } : {}),
    filters: apiFilters(form.filters, minStock),
    ...(form.exactConditions ? { exactConditions: form.exactConditions } : {}),
    limit: MAX_RESULTS,
  };
}

// The server refuses a text alone with both text lists off (400) unless a code in it finds a model, so the screen sends
// such a search and names the cause when it comes back refused
export function searchFailure(error: unknown, settings: SearchSettings | null, hasPhoto: boolean): ErrorText {
  const isRefused = error instanceof ApiError && error.failure.kind === "status" && error.failure.status === BAD_REQUEST;
  return isRefused && settings && hasNoListFor(settings, hasPhoto)
    ? { message: ({ t }) => t("settings.noList"), detail: null }
    : errorTextFor(error, searchErrorText);
}

// One search at a time: each is paid, so a second press while one runs, or while its photos are still read, is dropped
// rather than queued. Settles with whether the task ran; a failed task frees the next one too.
export function createSingleFlight(): (task: () => Promise<void>) => Promise<boolean> {
  let isRunning = false;
  return async (task) => {
    if (isRunning) return false;
    isRunning = true;
    try {
      await task();
      return true;
    } finally {
      isRunning = false;
    }
  };
}
