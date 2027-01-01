import { PRICE_TERMS, SOURCE_KINDS, type SearchResponse, type SearchResult } from "@/core/api";

// The answer of a search as the cards and the notes above them read it (core/api.ts, SearchResponse, as
// src/search/search.ts, results.ts and query-parse-contract.ts make it): a server of another version, or a proxy's page,
// fails as a bad answer rather than breaking the page as it draws. Fields the screen does not read are not checked. Pure.
type Fields = Record<string, unknown>;
// A field's name and whether the field is what the screen reads
type Check = readonly [string, (fields: Fields) => boolean];

const CONFIDENCE_LEVELS: readonly unknown[] = ["high", "medium", "low"];
const SOURCE_KIND_VALUES: readonly unknown[] = SOURCE_KINDS;
const PRICE_TERM_VALUES: readonly unknown[] = PRICE_TERMS;
// A link the card puts in an href: the supplier's page on the web, never a script
const WEB_URL = /^https?:\/\//i;

const isObject = (value: unknown): value is Fields => typeof value === "object" && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === "string";
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isStringOrNull = (value: unknown) => value === null || isString(value);
const isNumberOrNull = (value: unknown) => value === null || isNumber(value);
const isObjectOrNull = (value: unknown) => value === null || isObject(value);
const isListOf = (value: unknown, isItem: (item: unknown) => boolean) => Array.isArray(value) && value.every(isItem);

// The first field of the checks that fails, or null
function failedField(value: unknown, checks: readonly Check[]): string | null {
  if (!isObject(value)) return "";
  return checks.find(([, check]) => !check(value))?.[0] ?? null;
}

const isPhoto = (value: unknown) => isObject(value) && isString(value.url) && isStringOrNull(value.urlLarge)
  && isStringOrNull(value.thumbUrl);

// The price of an order placed online, only of a competitor that gives a discount on it
const isOnlinePrice = (value: unknown) => value === undefined
  || (isObject(value) && isString(value.amount) && isNumber(value.percent));

const isPrice = (value: unknown) => value === null
  || (isObject(value) && isString(value.amount) && isString(value.currency) && isNumber(value.minQuantity)
    && isOnlinePrice(value.online));

// A further step of the price for a run size (core/quantity-price.ts)
const isPriceStep = (value: unknown) => isObject(value) && isString(value.amount) && isNumber(value.minQuantity)
  && isOnlinePrice(value.online);

const isVariant = (value: unknown) => isObject(value) && isString(value.sku) && isStringOrNull(value.color)
  && isListOf(value.colorGroups, isString) && isStringOrNull(value.size) && isNumberOrNull(value.inStock)
  && isObjectOrNull(value.nextArrival) && isPrice(value.price) && isListOf(value.priceSteps, isPriceStep)
  && isStringOrNull(value.offer);

const isConfidence = (value: unknown) => value === null
  || (isObject(value) && isNumber(value.percent) && CONFIDENCE_LEVELS.includes(value.level));

const RESULT_CHECKS: readonly Check[] = [
  ["modelId", (result) => Number.isInteger(result.modelId)],
  ["rank", (result) => isNumber(result.rank)],
  ["code", (result) => isString(result.code)],
  ["name", (result) => isStringOrNull(result.name)],
  ["source", (result) => isObject(result.source) && isString(result.source.code) && isString(result.source.name)
    && SOURCE_KIND_VALUES.includes(result.source.kind)],
  ["category", (result) => isListOf(result.category, isString)],
  ["pageUrl", (result) => result.pageUrl === null || (isString(result.pageUrl) && WEB_URL.test(result.pageUrl))],
  // The card formats the date: a string that is none would show as an invalid one
  ["collectedAt", (result) => result.collectedAt === null || (isString(result.collectedAt) && !Number.isNaN(Date.parse(result.collectedAt)))],
  ["priceTerms", (result) => result.priceTerms === null || PRICE_TERM_VALUES.includes(result.priceTerms)],
  ["matchedCode", (result) => isStringOrNull(result.matchedCode) && isNumberOrNull(result.matchedCodeModels)],
  ["conditionMatch", (result) => isObjectOrNull(result.conditionMatch)],
  ["nearConditions", (result) => result.nearConditions === undefined || Array.isArray(result.nearConditions)],
  ["confidence", (result) => isConfidence(result.confidence)],
  ["lists", (result) => isObject(result.lists)],
  ["photos", (result) => isListOf(result.photos, isPhoto)],
  ["colorPhotos", (result) => result.colorPhotos === undefined
    || (isObject(result.colorPhotos) && Object.values(result.colorPhotos).every(isPhoto))],
  ["variants", (result) => isListOf(result.variants, isVariant)],
];

// A range of a condition or a suggested price: each end a number or null
const isRange = (value: unknown): value is Fields => isObject(value) && isNumberOrNull(value.min) && isNumberOrNull(value.max);
const isSizeRange = (value: unknown) => isObject(value) && isListOf(value.min, isNumber) && isListOf(value.max, isNumber);

// What a condition says on its tick (core/condition-text.ts); the later four are absent from an older server
const isCondition = (value: unknown) => isObject(value) && (value.volumeMl === null || isRange(value.volumeMl))
  && isListOf(value.materials, isString) && (value.sizeCm === null || isSizeRange(value.sizeCm))
  && (value.printTechniques === undefined || isListOf(value.printTechniques, isString))
  && [value.sheets, value.gsm, value.priceEur].every((range) => range === undefined || range === null || isRange(range));

// A key of a newer server passes here and is left out of the ticks (exact-conditions.ts, namedConditions)
const isExactCondition = (value: unknown) => isObject(value) && isString(value.key) && isNumberOrNull(value.models) && typeof value.isHeld === "boolean";

const isExactAnswer = (value: unknown) => value === undefined || value === null
  || (isObject(value) && isListOf(value.conditions, isExactCondition) && isNumberOrNull(value.together) && isNumberOrNull(value.hidden));

function isQueryParse(value: unknown): boolean {
  if (value === null) return true;
  if (!isObject(value)) return false;
  if (value.status === "unavailable") return isString(value.reason);
  const suggested = value.suggestedFilters;
  return value.status === "ok" && isStringOrNull(value.englishText) && isListOf(value.conditions, isCondition)
    && isObject(suggested) && isListOf(suggested.sharedCategories, isString) && isListOf(suggested.colors, isString)
    && isListOf(suggested.materials, isString)
    && (suggested.price === null || (isRange(suggested.price) && isStringOrNull(suggested.price.currency)));
}

// A check of a product's features (src/search/feature-check.ts) as the note above the results sums it
function isFeatureCheck(value: unknown): boolean {
  if (!isObject(value)) return false;
  if (value.status === "unavailable") return isString(value.reason);
  return value.status === "ok" && isNumber(value.checked) && isNumber(value.fits) && isNumber(value.against);
}

const RESPONSE_CHECKS: readonly Check[] = [
  ["searchId", (answer) => isString(answer.searchId)],
  ["model", (answer) => isString(answer.model)],
  ["isComplete", (answer) => typeof answer.isComplete === "boolean"],
  ["hasCloseMatch", (answer) => answer.hasCloseMatch === null || typeof answer.hasCloseMatch === "boolean"],
  ["tookMs", (answer) => isNumber(answer.tookMs)],
  ["queryParse", (answer) => isQueryParse(answer.queryParse)],
  ["exact", (answer) => isExactAnswer(answer.exact)],
  ["results", (answer) => Array.isArray(answer.results)],
  ["settings", (answer) => answer.settings === undefined || isObject(answer.settings)],
  ["changedSettings", (answer) => answer.changedSettings === undefined || isListOf(answer.changedSettings, isString)],
  ["featureChecks", (answer) => answer.featureChecks === undefined || isListOf(answer.featureChecks, isFeatureCheck)],
];

// The first field of the answer the screen cannot read («results.3.photos»), "" for no object at all; null: none
export function searchAnswerProblem(value: unknown): string | null {
  const failed = failedField(value, RESPONSE_CHECKS);
  if (failed !== null || !isObject(value) || !Array.isArray(value.results)) return failed;
  for (const [index, result] of value.results.entries()) {
    const field = failedField(result, RESULT_CHECKS);
    if (field !== null) return `results.${index}${field ? `.${field}` : ""}`;
  }
  return null;
}

export function isSearchResponse(value: unknown): value is SearchResponse {
  return searchAnswerProblem(value) === null;
}

export function isSearchResult(value: unknown): value is SearchResult {
  return failedField(value, RESULT_CHECKS) === null;
}
