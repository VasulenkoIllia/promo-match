// The search of stage 4 (docs/integrations.md, «Пошук»): a code in the text looked up and taken out of it (src/search/
// codes.ts), the text read by Claude (translated into English, src/search/query-parse.ts), the query's vectors from the
// same provider as the catalogue's (role query), while each kind of list counts its candidates to pick an exact or an
// index scan («Точний пошук»), the nearest photos and model texts per list, the lists fused by RRF, the models a code
// named put first, then the models' details.
import { type CategoryEntry, loadTaxonomy } from "../categories/taxonomy.js";
import { ConfigError } from "../config.js";
import type { Spend } from "../costs/ledger.js";
import { Budget } from "../embeddings/batch.js";
import { type EmbeddingProvider, providerFromEnv } from "../embeddings/provider.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { categoriesNamedAlone, categoryLiftOf } from "./category-word.js";
import { type CodeHit, codeHits, codeTokens, textWithoutCodes, withCodeHits } from "./codes.js";
import { fittingEntries, passConditions, passFilters } from "./condition-pass.js";
import {
  conditionMatches, DEFAULT_DEMOTION, type Demotion, demoteByConditions, hasConditions, isDemoting, type ModelFacts, NO_CONDITIONS,
} from "./conditions.js";
import { readCardPhotos } from "./color-photos.js";
import { measuredQuery } from "./confidence.js";
import { checkFeatures, type FeatureCheck, type FeatureChecker, NO_UNWANTED, type Unwanted } from "./feature-check.js";
import {
  DEFAULT_SEARCH_MODEL, SEARCH_MODEL_NAMES, SEARCH_MODELS, type SearchModelName, TEXT_VARIANTS, type TextVariantName,
} from "./models.js";
import {
  addVotes, combineLists, type FusedModel, fuseLists, hasCloseText, interleave, liftModels, type ListEntry, type ListName, rankPhotoHits,
  rankTextHits,
} from "./rank.js";
import { ModelNotConfigured, SearchInputError, SearchTimedOut } from "./errors.js";
import { type ExactAnswer, oneProductConditions, withExact } from "./exact.js";
import { keepConfirmed, type OnCountFailure, readConditionCounts, readHiddenCount } from "./exact-store.js";
import { withNameHits } from "./name-match.js";
import { NameIndexCache, NO_NAME_MATCH, readNameMatch } from "./name-match-store.js";
import { sinkOtherTypes } from "./other-types.js";
import { correctHubs, type Hubness } from "./hubness.js";
import { type QueryParse, type QueryParser } from "./query-parse.js";
import type { ColorGroup, Conditions } from "./query-parse-contract.js";
import { type QueryImage, type SearchInput, searchedLists } from "./request.js";
import { assembleResults, cardFirstVariants, cardGroupVariants, type SearchResult } from "./results.js";
import { DEFAULT_SCOPE } from "./scope.js";
import { SearchSpends, type VectorSpend } from "./spends.js";
import {
  type CandidateQuery, countCandidates, EXACT_MAX_ROWS, type FilterOptions, type FreshRuns, type ListKind, type ListScan,
  type NearestQuery, readCodeMatches, readFreshRuns, readModelColors, readModelFacts, readModels, readModelsInCategories,
  readNearestPhotos, readNearestTexts, readOptions, readPassingModels, readPhotos, readSharedCategoryIds, readSourceCodes,
  readVariants, type SearchFilters, type StoreFilters,
} from "./store.js";
import { hasExclusions, liftColored, sinkExcluded } from "./traits.js";
import { type SearchTuning, tuningOf } from "./tuning.js";

// Rows a list fetches, by its kind: a model has a few photos per colour, a text one row, and the fusion sees models
// ranked low in one list but high in another. The same for every limit: a limit only cuts the ranking, so 12 and 100
// results keep one order, and what was measured at this depth (README «Незалежний тест») holds for both.
const LIST_ROWS: Record<ListKind, number> = { photo: 288, text: 100 };
// With every photo of a model (the setting «Усі фото товару»), about 11 photos a model against 3 (192 thousand photos
// of 18 thousand models, 2026-11-23), so a photo list fetches as many as pgvector's ef_search reaches, for about as
// many models as with 288
const ALL_PHOTOS_LIST_ROWS: Record<ListKind, number> = { photo: 1_000, text: LIST_ROWS.text };
// A list that exactMaxRows gives no larger bound is exact up to this many candidates per row it asks for: with more, the
// index fills it from the nearest ones that pass, no slower than a sort of them all (the copy of prod 2026-12-08: the
// 100 texts under a minimum stock in 7-9 ms against 87-102 exact, those of a source in 8-32 ms against 7-29, none of
// 310 lists short, 97-99% of the exact rows; docs «Пошук»). That holds while the index has up to about 110-155 thousand
// vectors: 5 times the 22-31 thousand tuples at which its memory ends a scan (src/search/store.ts, SCAN_MEM_MULTIPLIER;
// the texts' index had 19 thousand then, fewer than a scan reaches, so the bound does not touch it). With more, such a
// list may stop short (isComplete false), as the photo lists of a source did, and this rule is to be weighed again.
const EXACT_ROWS_PER_ROW_ASKED = 5;

// The search's own spending limits, at list prices before each call, per calendar day of the process (TZ), $1 by
// default: SEARCH_BUDGET_USD for the embedding of the query, QUERY_PARSE_BUDGET_USD for Claude's reading of its text.
// The counters live in the process: a restart starts the day again.
const DEFAULT_DAILY_BUDGET_USD = 1;

export type BudgetName = "SEARCH_BUDGET_USD" | "QUERY_PARSE_BUDGET_USD" | "FEATURE_CHECK_BUDGET_USD";

function dailyLimitUsdFromEnv(name: BudgetName): number {
  const raw = process.env[name];
  if (!raw) return DEFAULT_DAILY_BUDGET_USD;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) throw new ConfigError(`${name} must be a positive number, got "${raw}"`);
  return value;
}

function localDay(): string {
  const now = new Date();
  return `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
}

export class DailyBudget {
  #day = "";
  #budget: Budget;

  constructor(readonly limitUsd: number, readonly limitName: BudgetName = "SEARCH_BUDGET_USD",
    private readonly today: () => string = localDay) {
    this.#budget = new Budget(limitUsd, limitName);
  }

  // Throws BudgetReached (src/embeddings/batch.ts) when the call would pass the day's limit
  reserve(usd: number): void {
    const day = this.today();
    if (day !== this.#day) {
      this.#day = day;
      this.#budget = new Budget(this.limitUsd, this.limitName);
    }
    this.#budget.reserve(usd);
  }
}

export function dailyBudgetFromEnv(name: BudgetName): DailyBudget {
  return new DailyBudget(dailyLimitUsdFromEnv(name), name);
}

interface QueryVectors {
  // One per photo of the query, in its order
  images?: number[][];
  text?: number[];
}

// Every photo of the query, the first first
export function queryImagesOf({ image, moreImages }: Pick<SearchInput, "image" | "moreImages">): QueryImage[] {
  return image ? [image, ...moreImages ?? []] : [];
}

type ProviderFor = (model: SearchModelName) => EmbeddingProvider;

const providerFromEnvFor: ProviderFor = (model) => providerFromEnv(SEARCH_MODELS[model].provider).provider;

// One provider per model, made on first use from its key in the environment
export class QueryEmbedder {
  #providers = new Map<SearchModelName, EmbeddingProvider>();

  constructor(private readonly budget: DailyBudget, private readonly providerFor: ProviderFor = providerFromEnvFor) {}

  provider(model: SearchModelName): EmbeddingProvider {
    let provider = this.#providers.get(model);
    if (!provider) {
      try {
        provider = this.providerFor(model);
      } catch (error) {
        if (error instanceof ConfigError) throw new ModelNotConfigured(`${model} is not configured: ${error.message}`);
        throw error;
      }
      // The vectors of the catalogue carry the provider's name: a query of another model would compare apples to pears
      if (provider.name !== model) throw new Error(`the provider of ${model} is ${provider.name}`);
      this.#providers.set(model, provider);
    }
    return provider;
  }

  isConfigured(model: SearchModelName): boolean {
    try {
      this.provider(model);
      return true;
    } catch (error) {
      if (error instanceof ModelNotConfigured) return false;
      throw error;
    }
  }

  // The calls of one search (each product of the query, each photo) are priced together before any goes, so a budget
  // that allows some of them makes none and no call is paid for an answer the budget then refuses; the first failure
  // stops all the others. A photo a call of its own: a provider's request holds a few photos of a few megabytes at most.
  // Each call that answers is paid: onPaid (which must not throw) gets it then, so a search that fails after it still
  // counts it. A call cut short by the first failure or the search's deadline counts as nothing, though the provider
  // may have billed it.
  async embed(model: SearchModelName, inputs: QueryInput[], signal: AbortSignal,
    onPaid: (spend: VectorSpend) => void = () => undefined): Promise<QueryVectors[]> {
    const provider = this.provider(model);
    const photoSpend = ({ info }: QueryImage): VectorSpend =>
      ({ photos: 1, textChars: 0, listUsd: provider.priceUsd({ imagePixels: [info.width * info.height], textChars: 0 }) });
    const textSpend = (text: string): VectorSpend =>
      ({ photos: 0, textChars: text.length, listUsd: provider.priceUsd({ imagePixels: [], textChars: text.length }) });
    this.budget.reserve(inputs.reduce((sum, { text, images = [] }) => sum + (text ? textSpend(text).listUsd : 0)
      + images.reduce((photos, image) => photos + photoSpend(image).listUsd, 0), 0));
    const firstFailure = new AbortController();
    const callSignal = AbortSignal.any([signal, firstFailure.signal]);
    const countPaid = (spend: VectorSpend) => (result: { vectors: number[][] }) => {
      onPaid(spend);
      return result.vectors[0];
    };
    const stopOthersOnFailure = (error: unknown) => {
      firstFailure.abort(error);
      throw error;
    };
    return Promise.all(inputs.map(async ({ text, images = [] }) => {
      const [imageVectors, textVector] = await Promise.all([
        Promise.all(images.map((image) => provider.embedImages([{ bytes: image.bytes, mimeType: image.info.mimeType }], "query", callSignal)
          .then(countPaid(photoSpend(image)), stopOthersOnFailure))),
        text ? provider.embedTexts([{ title: null, text }], "query", callSignal)
          .then(countPaid(textSpend(text)), stopOthersOnFailure) : undefined,
      ]);
      const vectors = imageVectors.filter((vector) => vector !== undefined);
      if (vectors.length < images.length) throw new Error(`${model} gave ${vectors.length} vectors for ${images.length} photos`);
      return { ...(images.length ? { images: vectors } : {}), text: textVector };
    }));
  }
}

// What one call set embeds: a product's text, the query's photos beside the first
interface QueryInput {
  text?: string;
  images?: QueryImage[];
}

export interface SearchResponse {
  model: SearchModelName;
  lists: ListName[];
  // false: a list through the index stopped short of its rows, so models nearer than some of those found may be missing
  isComplete: boolean;
  // false: the catalogue holds nothing near the text, the results are only the nearest there is; null: nothing to say
  hasCloseMatch: boolean | null;
  // The text as Claude read it, with the filters it suggests; null when no list uses the text or the parse is off
  queryParse: QueryParse | null;
  tookMs: number;
  // What this search paid at list prices, by action (src/search/spends.ts): the server's own, never sent to the browser
  spends: Spend[];
  // Claude's check of the features of each product's first models (src/search/feature-check.ts); empty when the setting
  // is off or no product has a phrase
  featureChecks: FeatureCheck[];
  // The conditions the text names and how many models confirm them (src/search/exact.ts); null: the text was not read,
  // or it asks for several products
  exact: ExactAnswer | null;
  // The name match's read failed and the order went without it (src/search/name-match-store.ts): the server's own, for
  // the log
  nameMatchFailure?: string;
  // Why a count of `exact` was not made, for the log as well
  countFailures?: string[];
  results: SearchResult[];
}

interface ModelOption {
  name: SearchModelName;
  provider: string;
  isDefault: boolean;
  isConfigured: boolean;
}

export interface SearchOptions extends FilterOptions {
  models: ModelOption[];
}

// A query of a list that ran past its timeout and what the search did then, for the server's log alone (src/search/
// routes.ts): a sign of a slow database that the answer does not carry. Nothing of the query's text or photo.
export interface ListTimeout {
  // The kind of the lists a count stands for, else the list's name
  list: ListKind | ListName;
  // The count of a kind's candidates, an exact list, a list through the index
  query: "count" | "exact" | "index";
  // index: the list went through the index instead; left-out: the ranking went on without the list (the search may
  // still fail for another); failed: the list failed the search
  outcome: "index" | "left-out" | "failed";
}

type OnListTimeout = (timeout: ListTimeout) => void;

export interface SearchService {
  // onPaid (which must not throw): what the search has paid so far, each time a paid call answers, so a caller still has
  // it when the search fails afterwards. A call still going when another step fails may answer after the search has
  // failed: it is told then, too late for a caller that has written what it had. onListTimeout (which must not throw):
  // each timeout of the first pass's lists as it happens, of a search that fails afterwards too, though one that comes
  // after another list has failed the search is told too late, as a paid call is; the second pass and the traits give
  // way to a timeout unsaid (keepRankingOnTimeout).
  search(input: SearchInput, signal: AbortSignal, onPaid?: (spends: Spend[]) => void, onListTimeout?: OnListTimeout):
    Promise<SearchResponse>;
  options(): Promise<SearchOptions>;
}

interface ListQuery {
  name: ListName;
  kind: ListKind;
  query: NearestQuery;
}

function kindOf(name: ListName): ListKind {
  return name.endsWith("-photo") ? "photo" : "text";
}

// The most candidates a list ranks exactly. A category follows what a photo shows, so under it the index both stops
// short (hnsw.max_scan_tuples) and passes over near candidates: clothing with a mug photo, 110-136 of the 288 nearest
// (EXPLAIN 2026-10-30). The suppliers' marks pass about one vector in a hundred (decision 2026-12-07): the index would
// scan to its bound and still come short, so they go as a category does, exact while the count fits. A source and a
// minimum stock do not follow the photo, but a photo list that fits has a tenth of the photo index's vectors at most
// (205 thousand): on the copy of prod 2026-12-08, of 370 such lists through the index 43 stopped short (5 of Easy
// Gifts' 20), and they found 47-98% of the exact rows in 96-433 ms at the median of a filter, where the exact list
// takes 24-174 ms (decision 2026-12-08, docs «Пошук»). The exact conditions of the text (src/search/exact.ts) go as a
// category does: they follow what a photo shows. Most leave a few to a couple of thousand models; a wide one, such as pad
// or laser printing, 15 thousand, whose text list takes 221 ms (EXPLAIN 2026-12-22). A text list stays otherwise with
// EXACT_ROWS_PER_ROW_ASKED: its index is small and fills a hundred rows at once.
export function exactMaxRows(filters: StoreFilters, rows: number, kind: ListKind): number {
  const isNarrow = Boolean(filters.categories?.length || filters.sharedCategoryIds || filters.offers?.length || filters.exact);
  const hasSourceOrStock = Boolean(filters.sources?.length || filters.minStock !== undefined);
  return isNarrow || (kind === "photo" && hasSourceOrStock) ? EXACT_MAX_ROWS
    : Math.min(rows * EXACT_ROWS_PER_ROW_ASKED, EXACT_MAX_ROWS);
}

// Each kind of list goes exact when its candidates, counted up to that most, fit; through the index otherwise, so an
// index list always has more candidates than rows to fetch
async function listScans(db: PrismaClient, query: CandidateQuery, limits: Record<ListKind, number>, kinds: ListKind[],
  maxRows = exactMaxRows, onTimeout: OnListTimeout = () => undefined): Promise<Partial<Record<ListKind, ListScan>>> {
  const scans = await Promise.all(kinds.map(async (kind) => {
    const upTo = maxRows(query.filters, limits[kind], kind);
    const candidates = await countCandidates(db, kind, query, upTo).catch((error: unknown) => {
      // A count past its timeout leaves the list to the index, as before the count, rather than failing the search and
      // the paid call beside it: no index narrows these filters, so an exact list would be slow too, and an index list
      // that stops short says so (isComplete)
      if (!(error instanceof SearchTimedOut)) throw error;
      onTimeout({ list: kind, query: "count", outcome: "index" });
      return upTo + 1;
    });
    return [kind, candidates <= upTo ? "exact" : "index"] as const;
  }));
  return Object.fromEntries(scans);
}

// A photo's lists for each photo of the query (combined in readRanking), a text's once
function nearestQueries(lists: ListName[], vectors: QueryVectors, candidates: CandidateQuery,
  limits: Record<ListKind, number>, scans: Partial<Record<ListKind, ListScan>>): ListQuery[] {
  return lists.flatMap((name) => {
    const forList = name.startsWith("image-") ? vectors.images ?? [] : vectors.text ? [vectors.text] : [];
    if (!forList.length) throw new Error(`no query vector for the list ${name}`);
    const kind = kindOf(name);
    const scan = scans[kind];
    if (!scan) throw new Error(`no scan for the list ${name}`);
    return forList.map((vector) => ({ name, kind, query: { ...candidates, vector, limit: limits[kind], scan } }));
  });
}

// A list short of its rows through the index stopped at the scan's limit: such a list has more candidates than rows.
// A full one is not proof of the nearest rows: past EXACT_MAX_ROWS under a category, a mark, a source or a minimum stock
// the index may pass over some.
function isListComplete(query: NearestQuery, rows: number): boolean {
  return query.scan === "exact" || rows >= query.limit;
}

interface ReadList {
  entries: ListEntry[];
  isComplete: boolean;
  // Past its timeout and left out of the ranking
  isLeftOut?: boolean;
}

const LEFT_OUT: ReadList = { entries: [], isComplete: false, isLeftOut: true };

async function readScan(db: PrismaClient, kind: ListKind, query: NearestQuery): Promise<ReadList> {
  if (kind === "photo") {
    const hits = await readNearestPhotos(db, query);
    return { entries: rankPhotoHits(hits), isComplete: isListComplete(query, hits.length) };
  }
  const hits = await readNearestTexts(db, query);
  return { entries: rankTextHits(hits), isComplete: isListComplete(query, hits.length) };
}

// An exact list past its timeout (every candidate's vector is read, slow on a cold cache) goes through the index rather
// than failing the search beside the paid call; an index list that stops short says so (isComplete). Not one over
// models given by id: the index scan stops at its bound long before it meets a few hundred models among a catalogue,
// so the list is left empty and incomplete instead.
async function readList(db: PrismaClient, { name, kind, query }: ListQuery, onTimeout: OnListTimeout = () => undefined):
  Promise<ReadList> {
  try {
    return await readScan(db, kind, query);
  } catch (error) {
    if (query.scan !== "exact" || !(error instanceof SearchTimedOut)) throw error;
    const isLeftOut = query.filters.modelIds !== undefined;
    onTimeout({ list: name, query: "exact", outcome: isLeftOut ? "left-out" : "index" });
    return isLeftOut ? LEFT_OUT : readScan(db, kind, { ...query, scan: "index" });
  }
}

// The list a ranking stands on: the query's photo against the catalogue's photos, else its text against the models'
// texts. What the other lists find without it was never measured as an answer (a photo's models by their texts alone,
// under a confidence fit with the photo list), so its timeout fails the search. With neither among the lists (a setting
// turned the text's off, the quality test asked for others) no list leads, and any list's timeout fails the search.
function leadingList(queries: ListQuery[]): ListName | undefined {
  return (["image-photo", "text-text"] as const).find((name) => queries.some((each) => each.name === name));
}

// A list beside the leading one that runs past its timeout through the index (an exact one has gone there by then) is
// left out rather than failing the search and the paid call beside it (owner's decision 2026-12-08): the leading list
// has the answer, and the search says it may be incomplete (isComplete). Told at once, so the line of a search that the
// leading list then fails has this list's timeout too.
async function readListBeside(db: PrismaClient, each: ListQuery, leading: ListName | undefined, onTimeout: OnListTimeout):
  Promise<ReadList> {
  try {
    return await readList(db, each, onTimeout);
  } catch (error) {
    if (!(error instanceof SearchTimedOut)) throw error;
    const isLeading = leading === undefined || each.name === leading;
    onTimeout({ list: each.name, query: "index", outcome: isLeading ? "failed" : "left-out" });
    if (isLeading) throw error;
    return LEFT_OUT;
  }
}

// A source code the database does not know would only narrow the search to nothing: refused before the paid call
async function checkSources(db: PrismaClient, filters: SearchFilters): Promise<void> {
  const asked = [...filters.sources ?? [], ...(filters.categories ?? []).map((category) => category.source)];
  if (!asked.length) return;
  const known = new Set(await readSourceCodes(db));
  const unknown = [...new Set(asked.filter((code) => !known.has(code)))];
  if (unknown.length) throw new SearchInputError(`unknown source: ${unknown.join(", ")}`);
}

// The shared category codes as the ids of their categories; a code the list does not have, or codes with no category
// (a group emptied in the database), would only narrow the search to nothing, so they are refused before the paid call
async function resolveSharedCategories(db: PrismaClient, codes: string[]): Promise<number[]> {
  const rows = await readSharedCategoryIds(db, codes);
  const unknown = codes.filter((code) => !rows.some((row) => row.code === code));
  if (unknown.length) throw new SearchInputError(`unknown shared category: ${unknown.join(", ")}`);
  const ids = [...new Set(rows.flatMap((row) => (row.categoryId === null ? [] : [row.categoryId])))];
  if (!ids.length) throw new SearchInputError(`no categories in the shared category ${codes.join(", ")}`);
  return ids;
}

// The text as Claude read it, before anything is embedded
interface TextReading {
  text: string | undefined;
  queryParse: QueryParse | null;
  // The text gives details of the photo's product and orders only what the photo's lists found (the setting photoText
  // «refine»)
  isRefined: boolean;
  products: string[];
  // What is asked of each of those products
  conditions: Conditions[];
}

const NOTHING_READ: TextReading = { text: undefined, queryParse: null, isRefined: false, products: [], conditions: [NO_CONDITIONS] };

interface QueryReading {
  // One set per product of the text, the reference photo on the first; one set when the text names no products
  vectorSets: QueryVectors[];
  lists: ListName[];
  // The categories a text beside a photo only named: it adds no lists, they lift what is in them
  namedCategories: string[];
  // Claude's phrase of each of those products, which the feature check holds the models to; undefined: none
  phrases: (string | undefined)[];
}

const NOTHING_EMBEDDED: QueryReading = { vectorSets: [{}], lists: [], namedCategories: [], phrases: [undefined] };

type TextParser = Pick<QueryParser, "parse">;

function categoriesOfText(input: SearchInput, text: string | undefined, queryParse: QueryParse | null, categories: CategoryEntry[]):
  string[] {
  if (categoryLiftOf(input) === null || !input.image || text === undefined || queryParse?.status !== "ok") return [];
  const { products, suggestedFilters } = queryParse;
  return categoriesNamedAlone(products.length ? products : [text], suggestedFilters.sharedCategories, categories);
}

// Only a text some list uses is read (and paid for). A model without its key is refused before Claude is paid for. What
// is paid goes into spends as it is paid, here and in embedQuery.
async function readText(embedder: QueryEmbedder, parser: TextParser | undefined, input: SearchInput, lists: ListName[],
  signal: AbortSignal, spends: SearchSpends): Promise<TextReading> {
  embedder.provider(input.model);
  const text = lists.some((name) => name.startsWith("text-")) ? input.text : undefined;
  const isRefined = Boolean(input.isPhotoRefine && input.image) && lists.some((name) => name.startsWith("image-"));
  const queryParse = text !== undefined && input.parseQuery && parser
    ? await parser.parse(text, signal, { isWithPhoto: isRefined, onPaid: (reading) => spends.addReading(reading) }) : null;
  const read = queryParse?.status === "ok" ? queryParse : null;
  return {
    text, queryParse, isRefined,
    // Beside a photo whose details it gives, a text has the photo's product alone; with none read, the text goes as it is,
    // as it does without the setting: "300 ml" orders the photo's models by their texts
    products: read?.products.slice(0, isRefined ? 1 : undefined) ?? [],
    conditions: read?.conditions.length ? read.conditions.slice(0, isRefined ? 1 : undefined) : [NO_CONDITIONS],
  };
}

// Only the inputs the lists use are embedded (and paid for); the text is embedded in English when Claude read it, as it is
// otherwise. Beside a code, words Claude finds no product in ("Artikelnummer:") are not embedded: their nearest models
// would only follow the right one as noise.
async function embedQuery(embedder: QueryEmbedder, input: SearchInput, { text, queryParse, products }: TextReading, lists: ListName[],
  hasCodeHits: boolean, categories: CategoryEntry[], signal: AbortSignal, spends: SearchSpends): Promise<QueryReading> {
  const namedCategories = categoriesOfText(input, text, queryParse, categories);
  const isTextEmpty = namedCategories.length > 0 || (hasCodeHits && queryParse?.status === "ok" && !products.length);
  const [firstProduct, ...otherProducts] = isTextEmpty ? [undefined] : products.length ? products : [text];
  const inputs: QueryInput[] = [
    { images: lists.some((name) => name.startsWith("image-")) ? queryImagesOf(input) : undefined, text: firstProduct },
    ...otherProducts.map((product) => ({ text: product })),
  ];
  return {
    vectorSets: await embedder.embed(input.model, inputs, signal, (spend) => spends.addVectors(spend)), namedCategories,
    lists: isTextEmpty ? lists.filter((name) => !name.startsWith("text-")) : lists,
    phrases: isTextEmpty || !products.length ? [undefined] : products,
  };
}

// The search's and the catalogue's (src/catalog/store.ts): SearchInputError for a source or shared category not known
export async function resolveFilters(db: PrismaClient, filters: SearchFilters): Promise<StoreFilters> {
  const { sharedCategories, ...rest } = filters;
  const [sharedCategoryIds] = await Promise.all([
    sharedCategories ? resolveSharedCategories(db, sharedCategories) : undefined, checkSources(db, filters),
  ]);
  return sharedCategoryIds ? { ...rest, sharedCategoryIds } : rest;
}

interface ProductRanking {
  fused: FusedModel[];
  isComplete: boolean;
  // The lists a timeout left out of the ranking, one of several photos' too
  leftOut: ListName[];
}

interface RankedLists extends Pick<ProductRanking, "isComplete" | "leftOut"> {
  ranked: Partial<Record<ListName, ListEntry[]>>;
}

// The lists side by side, so the search waits for the slowest of them rather than for their sum. Each photo's list of a
// kind is combined into one: what the fusion weighs is the list's kind.
async function readLists(db: PrismaClient, queries: ListQuery[], hubness: Hubness | undefined, onTimeout: OnListTimeout):
  Promise<RankedLists> {
  const leading = leadingList(queries);
  const read = await Promise.all(queries.map(async (each) =>
    ({ name: each.name, ...await readListBeside(db, each, leading, onTimeout) })));
  const names = [...new Set(read.map((list) => list.name))];
  const ranked: Partial<Record<ListName, ListEntry[]>> = Object.fromEntries(names.map((name) => [name, combineLists(read
    .filter((list) => list.name === name).map((list) => (hubness ? correctHubs(name, list.entries, hubness) : list.entries)))]));
  const leftOut = [...new Set(read.filter((list) => list.isLeftOut).map((list) => list.name))];
  return { ranked, isComplete: read.every((list) => list.isComplete), leftOut };
}

// Deep: the ranking keeps every model the lists found, so whatever falls for a condition leaves its place to one from
// below the limit
async function readRanking(db: PrismaClient, queries: ListQuery[], { limit, listWeights }: Pick<SearchInput, "limit" | "listWeights">,
  isDeep: boolean, hubness: Hubness | undefined, onTimeout: OnListTimeout): Promise<ProductRanking> {
  const { ranked, isComplete, leftOut } = await readLists(db, queries, hubness, onTimeout);
  return { fused: fuseLists(ranked, isDeep ? Number.POSITIVE_INFINITY : limit, listWeights), isComplete, leftOut };
}

// «Текст поруч із фото: уточнення» (src/search/settings.ts, photoText): the photo's lists find the models, and the text's
// lists, run over those models alone, only order them, so the text brings no model of its own. Exact: up to some 1500
// models (4 photos, 388 rows each), and with all photos of a model tens of thousands of photo vectors, slow on a cold
// cache; past the timeout the text list is left out (readList).
async function readRefinedRanking(db: PrismaClient, queries: ListQuery[], input: Pick<SearchInput, "limit" | "listWeights">,
  isDeep: boolean, hubness: Hubness | undefined, onTimeout: OnListTimeout): Promise<ProductRanking> {
  const isPhotoList = (each: ListQuery) => each.name.startsWith("image-");
  const photo = await readLists(db, queries.filter(isPhotoList), hubness, onTimeout);
  const modelIds = [...new Set(Object.values(photo.ranked).flat().map(({ modelId }) => modelId))];
  const textQueries = queries.filter((each) => !isPhotoList(each)).map((each) => ({
    ...each, query: { ...each.query, scan: "exact" as const, filters: { ...each.query.filters, modelIds } },
  }));
  const text = modelIds.length && textQueries.length ? await readLists(db, textQueries, hubness, onTimeout)
    : { ranked: {}, isComplete: true, leftOut: [] };
  const fused = fuseLists({ ...photo.ranked, ...text.ranked }, isDeep ? Number.POSITIVE_INFINITY : input.limit, input.listWeights);
  return { fused, isComplete: photo.isComplete && text.isComplete, leftOut: [...photo.leftOut, ...text.leftOut] };
}

// One read for the models of every product; each ranking ends cut to the limit
async function applyConditions(db: PrismaClient, rankings: ProductRanking[], conditions: Conditions[], demotion: Demotion,
  limit: number): Promise<FusedModel[][]> {
  const asked = rankings.flatMap((ranking, index) => (isDemoting(conditions[index] ?? NO_CONDITIONS, demotion) ? ranking.fused : []));
  const facts = await readModelFacts(db, [...new Set(asked.map((model) => model.modelId))]);
  return rankings.map((ranking, index) => {
    const each = conditions[index] ?? NO_CONDITIONS;
    return isDemoting(each, demotion) ? demoteByConditions(ranking.fused, each, facts, demotion, limit) : ranking.fused;
  });
}

// The ranking with the models of the categories lifted; deep, as for a condition, so a lift has models to pass
async function liftNamedCategories(db: PrismaClient, ranking: ProductRanking, codes: string[], lift: number): Promise<ProductRanking> {
  // A code the reader named and the database lacks lifts nothing: a suggestion never fails a search
  const ids = (await readSharedCategoryIds(db, codes)).flatMap(({ categoryId }) => (categoryId === null ? [] : [categoryId]));
  const inCategories = await readModelsInCategories(db, ranking.fused.map((model) => model.modelId), ids);
  return { ...ranking, fused: liftModels(ranking.fused, inCategories, lift) };
}

// The product's text lists again over the models that fit (src/search/condition-pass.ts). The facts follow what a photo
// shows, as a category does, so these lists go exact while they can. A list that stops short only votes less, and says
// nothing of the first pass's isComplete.
async function voteByConditions(db: PrismaClient, ranking: ProductRanking, lists: ListName[], vectors: QueryVectors,
  { candidates, limits, conditions, asked, weight }: { candidates: CandidateQuery; limits: Record<ListKind, number>; conditions: Conditions; asked: Conditions; weight: number }):
  Promise<ProductRanking> {
  const textLists = lists.filter((name) => name.startsWith("text-"));
  const fitting = { ...candidates, filters: passFilters(candidates.filters, conditions) };
  const scans = await listScans(db, fitting, limits, [...new Set(textLists.map(kindOf))], () => EXACT_MAX_ROWS);
  const read = await Promise.all(nearestQueries(textLists, vectors, fitting, limits, scans).map((each) => readList(db, each)));
  const facts = await readModelFacts(db, [...new Set(read.flatMap(({ entries }) => entries.map(({ modelId }) => modelId)))]);
  return { ...ranking, fused: addVotes(ranking.fused, read.map(({ entries }) => fittingEntries(entries, conditions, asked, facts)), weight) };
}

// The default scope narrows nothing a search before stage 8b did not
function hasAnyFilter({ scope, ...filters }: SearchFilters): boolean {
  return (scope !== undefined && scope !== DEFAULT_SCOPE)
    || Object.values(filters).some((value) => (Array.isArray(value) ? value.length > 0 : value !== undefined));
}

// The bound on the nearest text holds for a product a query names, over the whole catalogue: a filter narrows what is
// near, and a query of a fact alone ("FSC", "корк") stands far from each product that has it
export function canTellCloseness({ image, filters }: Pick<SearchInput, "image" | "filters">, queryParse: QueryParse | null): boolean {
  return image === undefined && queryParse?.status === "ok" && queryParse.products.length > 0 && !hasAnyFilter(filters);
}

// What only moves places gives way to a timeout: the search has its lists and has paid for them
function keepRankingOnTimeout(ranking: ProductRanking): (error: unknown) => ProductRanking {
  return (error) => {
    if (error instanceof SearchTimedOut) return ranking;
    throw error;
  };
}

// The colour asked and what is ruled out, on the ranking of a product (src/search/traits.ts)
async function applyTraits(db: PrismaClient, ranking: ProductRanking, colors: ColorGroup[], conditions: Conditions, tuning: SearchTuning):
  Promise<ProductRanking> {
  const modelIds = ranking.fused.map(({ modelId }) => modelId);
  const [names, facts] = await Promise.all([readModelColors(db, modelIds), hasExclusions(conditions) ? readModelFacts(db, modelIds) : new Map<number, ModelFacts>()]);
  const lifted = tuning.colorLift !== null && colors.length ? liftColored(ranking.fused, names, colors, tuning.colorLift) : ranking.fused;
  const fused = tuning.exclusionFactor !== null && hasExclusions(conditions) ? sinkExcluded(lifted, facts, names, conditions, tuning.exclusionFactor) : lifted;
  return { ...ranking, fused };
}

interface NamedCodes {
  // The text without the codes the catalogues have; undefined when they were all it said
  text: string | undefined;
  hits: CodeHit[];
}

// Looked up before anything is paid for: a text of codes alone costs nothing. A code that fails the filters still leaves
// the text, which it would only confuse.
async function readNamedCodes(db: PrismaClient, { text, matchCodes }: SearchInput, filters: StoreFilters,
  freshRuns: FreshRuns): Promise<NamedCodes> {
  const tokens = text !== undefined && matchCodes ? codeTokens(text) : [];
  if (text === undefined || !tokens.length) return { text, hits: [] };
  const matches = await readCodeMatches(db, [...new Set(tokens.map((token) => token.toLowerCase()))], filters.scope);
  const named = tokens.filter((token) => matches.has(token.toLowerCase()));
  if (!named.length) return { text, hits: [] };
  const hits = codeHits(named, matches);
  const passing = new Set(await readPassingModels(db, hits.map((hit) => hit.modelId), filters, freshRuns));
  return { text: textWithoutCodes(text, named), hits: hits.filter((hit) => passing.has(hit.modelId)) };
}

// What the independent test tries beside the screen's search, each for its own model only: hubness, the correction of
// the lists (src/search/hubness.ts); textVariant, other vectors of the model texts (src/search/models.ts)
export interface SearchCandidate {
  hubness?: Hubness;
  textVariant?: TextVariantName;
}

// The models of other categories sunk in each ranking (src/search/other-types.ts)
async function sinkRankings(db: PrismaClient, rankings: ProductRanking[], codes: string[]): Promise<ProductRanking[]> {
  return Promise.all(rankings.map(async (ranking) => ({ ...ranking, fused: await sinkOtherTypes(db, ranking.fused, codes) })));
}

// The candidates of a product's second pass: beside a photo whose details the text gives, the models the photo found
// What each product's query rules out, for the check of features while the exclusion sinks (isExclusionSink)
function unwantedOf(conditions: Conditions[], tuning: SearchTuning): Unwanted[] {
  return conditions.map(({ excludedMaterials = [], excludedColors = [] }) => (tuning.exclusionFactor === null ? NO_UNWANTED
    : { materials: excludedMaterials, colors: excludedColors }));
}

function passCandidates(candidates: CandidateQuery, ranking: ProductRanking, isRefined: boolean): CandidateQuery {
  return isRefined ? { ...candidates, filters: { ...candidates.filters, modelIds: ranking.fused.map(({ modelId }) => modelId) } }
    : candidates;
}

interface PreparedQuery {
  reading: TextReading;
  embedded: QueryReading;
  // The search's filters, held to the conditions of the text where that is asked
  candidates: CandidateQuery;
  scans: Partial<Record<ListKind, ListScan>>;
  // Never rejects; still on its way, as only the answer waits for it
  counts: Promise<Omit<ExactAnswer, "hidden"> | null>;
}

// The text read, then, side by side, the query embedded, the candidates of its lists counted and so the models that
// confirm its conditions. The candidates wait for the reading only when its conditions hold them (exactConditions);
// otherwise they are counted beside it. base: under the user's filters alone, which the counts of the conditions stand on.
async function prepareQuery(db: PrismaClient, embedder: QueryEmbedder, parser: TextParser | undefined,
  { input, lists, base, listRows, hasCodeHits, categories }: {
    input: SearchInput; lists: ListName[]; base: CandidateQuery; listRows: Record<ListKind, number>; hasCodeHits: boolean; categories: CategoryEntry[];
  }, signal: AbortSignal, spends: SearchSpends, onListTimeout: OnListTimeout, onCountFailure: OnCountFailure): Promise<PreparedQuery> {
  // Codes alone leave nothing to read or to embed
  const reading = lists.length ? readText(embedder, parser, input, lists, signal, spends) : Promise.resolve(NOTHING_READ);
  const held = (read: TextReading): CandidateQuery =>
    ({ ...base, filters: withExact(base.filters, input.exactConditions, oneProductConditions(read.conditions)) });
  const narrowing = input.exactConditions === undefined ? Promise.resolve(base) : reading.then(held);
  // A reading that fails fails the search below
  const counts = reading.then((each) => {
    const asked = each.queryParse?.status === "ok" ? oneProductConditions(each.conditions) : null;
    return asked && readConditionCounts(db, base, asked, held(each).filters.exact, onCountFailure);
  }, () => null);
  const [read, candidates, embedded, scans] = await Promise.all([
    reading, narrowing,
    lists.length ? reading.then((each) => embedQuery(embedder, input, each, lists, hasCodeHits, categories, signal, spends)) : NOTHING_EMBEDDED,
    narrowing.then((query) => listScans(db, query, listRows, [...new Set(lists.map(kindOf))], exactMaxRows, onListTimeout)),
  ]);
  return { reading: read, embedded, candidates, scans, counts };
}

// parser undefined: the text is embedded as it is; checker undefined: no feature check, whatever the setting. The screen
// has no candidate.
export function createSearchService(db: PrismaClient, embedder: QueryEmbedder, parser?: TextParser,
  { hubness, textVariant }: SearchCandidate = {}, checker?: FeatureChecker): SearchService {
  const categories = loadTaxonomy().entries;
  const names = new NameIndexCache();
  return {
    async search(input, signal, onPaid, onListTimeout = () => undefined) {
      const started = performance.now();
      const spends = new SearchSpends(input.model, onPaid);
      const countFailures: string[] = [];
      const onCountFailure: OnCountFailure = (reason) => void countFailures.push(reason);
      const [freshRuns, filters] = await Promise.all([readFreshRuns(db), resolveFilters(db, input.filters)]);
      // The setting «Спершу товари з назвою із запиту» reads the text as typed, codes and all (src/search/name-match.ts).
      // Not beside a photo: there the photo decides or the text only refines what it found, and it was not measured.
      // Read beside the codes, the reading and the vectors: the first search after an import builds the index.
      const nameText = input.isNameMatch && input.image === undefined ? input.text : undefined;
      const nameMatch = nameText === undefined ? Promise.resolve(NO_NAME_MATCH) : readNameMatch(db, names, nameText, filters, freshRuns);
      const { text, hits: codes } = await readNamedCodes(db, input, filters, freshRuns);
      const searched: SearchInput = { ...input, text };
      const inputLists = searchedLists(searched, codes.length > 0);
      const isVariant = textVariant !== undefined && TEXT_VARIANTS[textVariant].model === input.model;
      const base: CandidateQuery = {
        model: input.model, ...(isVariant ? { textVariant } : {}), filters, freshRuns, ...(input.isAllPhotos ? { isAllPhotos: true } : {}),
      };
      const listRows = input.isAllPhotos ? ALL_PHOTOS_LIST_ROWS : LIST_ROWS;
      const [{ reading: { queryParse, conditions, isRefined }, candidates, embedded: { vectorSets, lists, namedCategories, phrases }, scans, counts: counting },
        { modelIds: namedIds, failure: nameMatchFailure }] = await Promise.all([
        prepareQuery(db, embedder, parser, { input: searched, lists: inputLists, base, listRows, hasCodeHits: codes.length > 0, categories },
          signal, spends, onListTimeout, onCountFailure),
        nameMatch,
      ]);
      const { exact } = candidates.filters;
      const { hits, nameIds } = await keepConfirmed(db, candidates, codes, namedIds);
      // The reference photo's lists go with the first product alone
      const demotion = input.demotion ?? DEFAULT_DEMOTION;
      const tuning = tuningOf(input);
      const suggested = queryParse?.status === "ok" ? queryParse.suggestedFilters.sharedCategories : [];
      const liftCodes = namedCategories.length ? namedCategories : suggested;
      const lift = namedCategories.length ? categoryLiftOf(input) ?? 1 : suggested.length ? tuning.textCategoryLift ?? 1 : 1;
      const colors = queryParse?.status === "ok" ? queryParse.suggestedFilters.colors : [];
      const hasTraits = (tuning.colorLift !== null && colors.length > 0) || (tuning.exclusionFactor !== null && conditions.some(hasExclusions));
      const pass = input.conditionPass ?? null;
      const passAsked = vectorSets.map(({ text: vector }: QueryVectors, index) => (vector
        ? passConditions(conditions[index] ?? NO_CONDITIONS, pass, candidates.filters) : null));
      const isSinking = Boolean(input.isOtherTypeSink) && liftCodes.length > 0;
      const rankings = await Promise.all(vectorSets.map((vectors, index) => (isRefined && !index ? readRefinedRanking : readRanking)(db,
        nearestQueries(index ? lists.filter((name) => name.startsWith("text-")) : lists, vectors, candidates, listRows, scans),
        // Deep for a name match too: a model it puts first keeps its lists and photos from past the limit
        input, lift > 1 || isSinking || isDemoting(conditions[index] ?? NO_CONDITIONS, demotion) || Boolean(passAsked[index]) || hasTraits
          || nameIds.length > 0,
        hubness?.model === input.model ? hubness : undefined, onListTimeout)));
      const lifted = lift > 1 ? await Promise.all(rankings.map((ranking) => liftNamedCategories(db, ranking, liftCodes, lift))) : rankings;
      const sunk = isSinking ? await sinkRankings(db, lifted, liftCodes) : lifted;
      const voted = await Promise.all(sunk.map(async (ranking, index) => {
        const held = passAsked[index];
        return held && pass ? voteByConditions(db, ranking, lists, vectorSets[index] ?? {}, {
          candidates: passCandidates(candidates, ranking, isRefined && !index), limits: listRows, conditions: held,
          asked: conditions[index] ?? NO_CONDITIONS, weight: pass.weight,
        }).catch(keepRankingOnTimeout(ranking)) : ranking;
      }));
      const traited = hasTraits ? await Promise.all(voted.map((ranking, index) =>
        applyTraits(db, ranking, colors, conditions[index] ?? NO_CONDITIONS, tuning).catch(keepRankingOnTimeout(ranking)))) : voted;
      const demoted = await applyConditions(db, traited, conditions, demotion, input.limit);
      const { rankings: checked, checks } = checker && input.isFeatureCheck
        ? await checkFeatures(db, checker, demoted, phrases, unwantedOf(conditions, tuning), signal, (check) => spends.addCheck(check))
        : { rankings: demoted, checks: [] };
      const fused = withCodeHits(withNameHits(interleave(checked, nameIds.length ? Number.POSITIVE_INFINITY : input.limit), nameIds),
        hits, input.limit);
      const modelIds = fused.map((model) => model.modelId);
      // The facts come after the order is settled: they fill the cards and move nothing
      const [models, variants, photos, facts, hidden, counts] = await Promise.all([
        readModels(db, modelIds), readVariants(db, modelIds, freshRuns),
        readPhotos(db, fused.flatMap((model) => model.photos.map((photo) => photo.photoId))),
        readModelFacts(db, conditions.some(hasConditions) ? modelIds : []),
        exact ? readHiddenCount(db, base, exact, modelIds, liftCodes, onCountFailure) : null,
        counting,
      ]);
      // The cards show first the variant a code named, else the colour the text names, and give the photo of each colour
      // for the screen's order (src/search/color-photos.ts); it moves nothing
      const cardPhotos = await readCardPhotos(db, cardFirstVariants(fused, variants, colors), cardGroupVariants(fused, variants));
      const hasCloseMatch = hasCloseText(input.model, rankings.map(({ fused: each }) => each),
        !hits.length && !nameIds.length && !exact && canTellCloseness(input, queryParse));
      // A list a timeout left out was not searched, as one the settings turn off: the confidence is of the lists read
      const leftOut = new Set(rankings.flatMap((ranking) => ranking.leftOut));
      return {
        model: input.model, lists, isComplete: rankings.every((ranking) => ranking.isComplete),
        hasCloseMatch,
        queryParse,
        tookMs: Math.round(performance.now() - started),
        spends: spends.list(),
        featureChecks: checks,
        exact: counts && { ...counts, hidden },
        ...(nameMatchFailure === undefined ? {} : { nameMatchFailure }),
        ...(countFailures.length ? { countFailures } : {}),
        results: assembleResults(fused, models, variants, photos, conditionMatches(fused, conditions, facts),
          measuredQuery(input.model, input.text, lists.filter((name) => !leftOut.has(name)), queryParse, hasCloseMatch),
          { colors, photos: cardPhotos }),
      };
    },

    async options() {
      const options = await readOptions(db);
      const models = SEARCH_MODEL_NAMES.filter((name) => SEARCH_MODELS[name].isOnScreen).map((name) => ({
        name, provider: SEARCH_MODELS[name].provider, isDefault: name === DEFAULT_SEARCH_MODEL,
        isConfigured: embedder.isConfigured(name),
      }));
      return { models, ...options };
    },
  };
}
