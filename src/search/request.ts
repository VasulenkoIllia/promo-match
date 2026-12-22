// The input of a search (stage 4), the same for the API (src/search/routes.ts) and the CLI (scripts/search.ts): a
// reference photo, a text or both, the embedding model, filters and how many models to return. The API's body is
// checked by the JSON schema below first; parseSearchBody then reads what the schema cannot (the image itself).
import { CATEGORY_CODE_PATTERN } from "../categories/codes.js";
import { type ImageInfo, inspectImage } from "../embeddings/image.js";
import { MATERIAL_CODES } from "../suppliers/materials.js";
import type { OfferKind } from "../suppliers/types.js";
import type { ConditionPass } from "./condition-pass.js";
import { CONDITION_KEYS, type Demotion } from "./conditions.js";
import { SearchInputError } from "./errors.js";
import type { ExactConditions } from "./exact.js";
import { DEFAULT_SEARCH_MODEL, SEARCH_MODEL_NAMES, type SearchModelName } from "./models.js";
import { LIST_NAMES, type ListName } from "./rank.js";
import { SOURCE_SCOPES } from "./scope.js";
import {
  CODE_DEFAULT_SETTINGS, mergeSettings, type SearchSettings, settingsInput, settingsSchema,
} from "./settings.js";
import type { SearchFilters } from "./store.js";
import type { SearchTuning } from "./tuning.js";

const DEFAULT_LIMIT = 24;
export const MAX_LIMIT = 100;
export const MAX_TEXT_CHARS = 1_000;
// The web app of stage 5 crops and shrinks the photo first; a phone photo as it is still fits
export const MAX_QUERY_IMAGE_BYTES = 8 * 1024 * 1024;
// Several photos of one product in a query (feedback item 14, owner's decision 2026-11-24): up to 4, all of them together
// at most two phone photos as they are; the screen sends each as a JPEG of a few hundred kilobytes. The journal's CHECK
// takes at most 3 after the first (migration search_journal_more_photos): a higher bound needs a migration too.
export const MAX_QUERY_IMAGES = 4;
const MAX_QUERY_IMAGES_BYTES = 2 * MAX_QUERY_IMAGE_BYTES;
const MAX_IMAGE_BASE64_CHARS = Math.ceil(MAX_QUERY_IMAGE_BYTES / 3) * 4;
const MAX_IMAGES_BASE64_CHARS = Math.ceil(MAX_QUERY_IMAGES_BYTES / 3) * 4;
const DATA_URL_PREFIX = /^data:image\/(?:jpeg|png);base64,/;
const DATA_URL_ROOM = 32;
// Room for the base64 images and the rest of the body
export const SEARCH_BODY_LIMIT_BYTES = MAX_IMAGES_BASE64_CHARS + MAX_QUERY_IMAGES * DATA_URL_ROOM + 64 * 1024;
const MAX_SOURCE_FILTERS = 50;
const MAX_CATEGORY_FILTERS = 50;
const MAX_CATEGORY_DEPTH = 5;
const MAX_NAME_CHARS = 200;
const MAX_MIN_STOCK = 10_000_000;
const MAX_VOLUME_ML = 1_000_000;
const MAX_SIDE_CM = 100_000;
const MAX_SIDES = 3;
// A source's code (source.code, e.g. "axpol"): its shape here, whether the database knows it in the search
// (src/search/search.ts, checkSources). The codes are not imported from src/suppliers/registry.ts, which reads the
// environment on import.
const SOURCE_CODE = { type: "string", pattern: "^[a-z0-9_-]{1,40}$" } as const;
const SIDES = {
  type: "array", minItems: 1, maxItems: MAX_SIDES, items: { type: "number", exclusiveMinimum: 0, maximum: MAX_SIDE_CM },
} as const;
const OFFERS: readonly OfferKind[] = ["promotion", "sale"];
// The supplier's marks a variant is to have, one of them: the search's filter and the catalogue's, which keeps its own
// beside its filters (src/catalog/request.ts)
export const offersSchema = {
  type: "array", minItems: 1, maxItems: OFFERS.length, uniqueItems: true, items: { type: "string", enum: OFFERS },
} as const;

// The reference photo: the journal of searches keeps it in the database for 90 days (src/search/journal.ts); never
// written to a log or a file
export interface QueryImage {
  bytes: Buffer;
  info: ImageInfo;
}

export interface SearchInput {
  text?: string;
  // The reference photo, the first when there are several: what has a photo or not reads it
  image?: QueryImage;
  // The other photos of the same product, each with lists of its own (src/search/rank.ts, combineLists)
  moreImages?: QueryImage[];
  model: SearchModelName;
  filters: SearchFilters;
  limit: number;
  // Which lists to fuse (src/search/rank.ts); by default every list the inputs allow. For the quality test (stage 8).
  lists?: ListName[];
  // Claude reads the text first (src/search/query-parse.ts); false embeds it as it is, for the quality test too
  parseQuery: boolean;
  // A code in the text is looked up first (src/search/codes.ts); false leaves it to the lists, for the quality test: a hit
  // by the code itself would say nothing of the search
  matchCodes: boolean;
  // How far a model falls for what the query asks of it (src/search/conditions.ts); by default DEFAULT_DEMOTION. For the
  // independent test.
  demotion?: Demotion;
  // What a text beside a photo does when it only names a category (src/search/category-word.ts); by default
  // DEFAULT_CATEGORY_LIFT. For the independent test.
  categoryLift?: number | null;
  // The lists again over the models that fit what the query asks (src/search/condition-pass.ts): CONDITION_PASS from the
  // setting isConditionPass, the independent test's own settings, or off (undefined, null)
  conditionPass?: ConditionPass | null;
  // What a run of the independent test tries on the ranking (src/search/tuning.ts); off by default
  tuning?: Partial<SearchTuning>;
  // A list's weight in the fusion (src/search/rank.ts, fuseLists), 1 when left out; from the search settings
  listWeights?: Partial<Record<ListName, number>>;
  // The lists the search settings turn off: never read nor paid for, whatever the inputs allow
  offLists?: ListName[];
  // The photo lists read every photo of a model (the setting isAllModelPhotos), not its 3 in the search
  isAllPhotos?: boolean;
  // A text beside a photo is read as details of the photo's product and orders only what the photo lists found (the
  // setting photoText «refine»)
  isPhotoRefine?: boolean;
  // A model of another category than the reading names sinks (the setting isOtherTypeSink)
  isOtherTypeSink?: boolean;
  // Claude checks the features of the first models against the text (the setting isFeatureCheck)
  isFeatureCheck?: boolean;
  // The models the text names by their name go first, after those of a code (the setting isNameMatch,
  // src/search/name-match.ts)
  isNameMatch?: boolean;
  // Only the models whose catalogue confirms the conditions the text names, all or those listed (src/search/exact.ts);
  // left out: none is held
  exactConditions?: ExactConditions;
}

// The filters of a search, the catalogue's too (src/catalog/request.ts)
export const searchFiltersSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    scope: { type: "string", enum: SOURCE_SCOPES },
    // An empty list would mean no filter while it reads as "none": a filter not wanted is left out
    sources: { type: "array", items: SOURCE_CODE, minItems: 1, maxItems: MAX_SOURCE_FILTERS, uniqueItems: true },
    categories: {
      type: "array",
      minItems: 1,
      maxItems: MAX_CATEGORY_FILTERS,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["source", "path"],
        properties: {
          source: SOURCE_CODE,
          path: {
            type: "array", minItems: 1, maxItems: MAX_CATEGORY_DEPTH,
            items: { type: "string", minLength: 1, maxLength: MAX_NAME_CHARS },
          },
        },
      },
    },
    // Codes of the shared category list: "drinkware" (a group) or "drinkware.mugs"
    sharedCategories: {
      type: "array", minItems: 1, maxItems: MAX_CATEGORY_FILTERS, uniqueItems: true,
      items: { type: "string", pattern: CATEGORY_CODE_PATTERN, maxLength: MAX_NAME_CHARS },
    },
    minStock: { type: "integer", minimum: 1, maximum: MAX_MIN_STOCK },
    offers: offersSchema,
    volumeMl: {
      type: "object", additionalProperties: false, minProperties: 1,
      properties: {
        min: { type: "number", minimum: 0, maximum: MAX_VOLUME_ML }, max: { type: "number", minimum: 0, maximum: MAX_VOLUME_ML },
      },
    },
    materials: {
      type: "array", minItems: 1, maxItems: MATERIAL_CODES.length, uniqueItems: true,
      items: { type: "string", enum: MATERIAL_CODES },
    },
    // Sides in centimetres, longest first
    sizeCm: {
      type: "object", additionalProperties: false, minProperties: 1, properties: { min: SIDES, max: SIDES },
    },
  },
} as const;

export const searchBodySchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    text: { type: "string", maxLength: MAX_TEXT_CHARS },
    // Base64 of a JPEG or PNG, or a data URL of one
    image: { type: "string", minLength: 1, maxLength: MAX_IMAGE_BASE64_CHARS + DATA_URL_ROOM },
    // Photos of one product, each as image; not with image
    images: {
      type: "array", minItems: 1, maxItems: MAX_QUERY_IMAGES,
      items: { type: "string", minLength: 1, maxLength: MAX_IMAGE_BASE64_CHARS + DATA_URL_ROOM },
    },
    model: { type: "string", enum: SEARCH_MODEL_NAMES },
    limit: { type: "integer", minimum: 1, maximum: MAX_LIMIT },
    parseQuery: { type: "boolean" },
    // The second pass over the models whose catalogue confirms what the query asks. Both flags are the settings
    // isParseQuery and isConditionPass under their names of before the settings; left out, the defaults hold.
    conditionPass: { type: "boolean" },
    // Some of the search settings for this search alone (src/search/settings.ts); the rest are the defaults
    settings: settingsSchema,
    filters: searchFiltersSchema,
    // «Лише точні збіги»: "all" the conditions the text names, known only once it is read, or those still ticked
    exactConditions: {
      anyOf: [
        { type: "string", const: "all" },
        { type: "array", minItems: 1, maxItems: CONDITION_KEYS.length, uniqueItems: true, items: { type: "string", enum: CONDITION_KEYS } },
      ],
    },
  },
} as const;

export interface SearchBody {
  text?: string;
  image?: string;
  images?: string[];
  model?: SearchModelName;
  limit?: number;
  parseQuery?: boolean;
  conditionPass?: boolean;
  settings?: Partial<SearchSettings>;
  filters?: SearchFilters;
  exactConditions?: ExactConditions;
}

// The photos of a body: image, or images, never both; together within MAX_QUERY_IMAGES_BYTES
function queryImages({ image, images }: Pick<SearchBody, "image" | "images">): QueryImage[] {
  if (image !== undefined && images !== undefined) throw new SearchInputError("give image or images, not both");
  const decoded = (images ?? (image === undefined ? [] : [image])).map(decodeBase64);
  const bytes = decoded.reduce((sum, each) => sum + each.length, 0);
  if (bytes > MAX_QUERY_IMAGES_BYTES) throw new SearchInputError(`the images are ${bytes} bytes, over ${MAX_QUERY_IMAGES_BYTES}`);
  return decoded.map(queryImage);
}

// The photo's type and size come from its bytes (src/embeddings/image.ts), never from a name or a header
export function queryImage(bytes: Buffer): QueryImage {
  if (!bytes.length) throw new SearchInputError("the image is empty");
  if (bytes.length > MAX_QUERY_IMAGE_BYTES) {
    throw new SearchInputError(`the image is ${bytes.length} bytes, over ${MAX_QUERY_IMAGE_BYTES}`);
  }
  const info = inspectImage(bytes);
  if (typeof info === "string") throw new SearchInputError(`the image cannot be used: ${info}`);
  return { bytes, info };
}

function decodeBase64(text: string): Buffer {
  const base64 = text.replace(DATA_URL_PREFIX, "");
  // Buffer.from skips characters outside the alphabet; such an image is refused rather than read in part
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) throw new SearchInputError("the image is not base64");
  return Buffer.from(base64, "base64");
}

// Every list the inputs allow, or the lists asked for when each has its input
export function listsFor(input: Pick<SearchInput, "text" | "image" | "lists">): ListName[] {
  const allowed = LIST_NAMES.filter((name) => (name.startsWith("image-") ? input.image : input.text) !== undefined);
  if (!input.lists) return allowed;
  const missing = input.lists.filter((name) => !allowed.includes(name));
  if (missing.length) throw new SearchInputError(`no input for the lists ${missing.join(", ")}`);
  return LIST_NAMES.filter((name) => input.lists?.includes(name));
}

// The text as the search reads it: blanks squeezed, and only blanks is no text
function queryText(text: string | undefined): string | undefined {
  return text?.replaceAll(/\s+/g, " ").trim() || undefined;
}

// Whether a query has a text, for «Авто» (src/search/settings.ts, photoWeightOf)
export function hasQueryText(text: string | undefined): boolean {
  return queryText(text) !== undefined;
}

export function searchInput(input: Omit<SearchInput, "model" | "limit" | "parseQuery" | "matchCodes"> & Partial<SearchInput>):
  SearchInput {
  const text = queryText(input.text);
  if (!text && !input.image) throw new SearchInputError("give a text, an image or both");
  const result: SearchInput = {
    ...input, text, model: input.model ?? DEFAULT_SEARCH_MODEL, limit: input.limit ?? DEFAULT_LIMIT,
    parseQuery: input.parseQuery ?? true, matchCodes: input.matchCodes ?? true,
  };
  listsFor(result);
  return result;
}

// The lists the search reads: every list the inputs allow but those the settings turn off. A query whose every list is
// off is refused before anything is paid for, unless a code in it found its model (codes, the lists' input without them).
export function searchedLists(input: Pick<SearchInput, "text" | "image" | "lists" | "offLists">, hasCodeHits: boolean): ListName[] {
  // The lists asked for were checked against the query as given (searchInput): a text of codes alone leaves its text
  // lists no input, and they go unread, as when no list is asked
  const allowed = listsFor({ text: input.text, image: input.image }).filter((name) => !input.lists || input.lists.includes(name));
  const lists = allowed.filter((name) => !input.offLists?.includes(name));
  if (allowed.length && !lists.length && !hasCodeHits) {
    throw new SearchInputError(`the search settings turn off every list of this query: ${allowed.join(", ")}`);
  }
  return lists;
}

// The settings of one search: the defaults, then the two flags of before the settings, then the body's settings. A flag
// and a setting of it that disagree are refused rather than one of them dropped.
export function searchSettingsOf(body: Pick<SearchBody, "parseQuery" | "conditionPass" | "settings">,
  defaults: SearchSettings): SearchSettings {
  const flags: Partial<SearchSettings> = { isParseQuery: body.parseQuery, isConditionPass: body.conditionPass };
  const asked = body.settings ?? {};
  const twice = (["isParseQuery", "isConditionPass"] as const)
    .filter((key) => flags[key] !== undefined && asked[key] !== undefined && flags[key] !== asked[key]);
  if (twice.length) throw new SearchInputError(`given twice with two values: ${twice.join(", ")}`);
  return mergeSettings(defaults, flags, asked);
}

// settings: the search's own, the route's searchSettingsOf over the admin's defaults; left out, the body's over the code's
export function parseSearchBody(body: SearchBody, settings = searchSettingsOf(body, CODE_DEFAULT_SETTINGS)): SearchInput {
  const [image, ...moreImages] = queryImages(body);
  return searchInput({
    text: body.text,
    image,
    ...(moreImages.length ? { moreImages } : {}),
    model: body.model,
    limit: body.limit,
    ...settingsInput(settings, hasQueryText(body.text)),
    filters: body.filters ?? {},
    ...(body.exactConditions ? { exactConditions: body.exactConditions } : {}),
  });
}
