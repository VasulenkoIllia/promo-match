// The journal of searches (docs/integrations.md, «Журнал пошуків»; owner's decision of 2026-11-23, docs/decisions.md):
// one row per search the API answered, so a complaint can be searched again as it was. The row is made here from the
// input and the answer: the text, Claude's reading, the reference photo the search embedded, the request, and the
// results as model, place and confidence, without purchase prices, and whether the answer was complete (owner's
// decision 2026-12-09): a manager's grade may stand on an answer without a list. The route starts the write once the
// answer is made and does not wait for it (src/search/routes.ts); the writes and the pruning are in
// src/search/journal-store.ts. The text and the photo go to the database only, never to a log.
import type { QueryParse } from "./query-parse.js";
import type { ExactConditions } from "./exact.js";
import { LIST_NAMES, type ListName } from "./rank.js";
import type { SearchInput } from "./request.js";
import type { ListTimeout, SearchResponse } from "./search.js";
import type { SearchSettings } from "./settings.js";
import type { SearchFilters } from "./store.js";

// The screen's photo is a JPEG of up to 1024 px (web-erp/src/lib/photo-frame.ts), a few hundred kilobytes; of a larger one, which did
// not come from the screen, only the size is kept
export const MAX_JOURNAL_PHOTO_BYTES = 1024 * 1024;

export interface JournalResult {
  modelId: number;
  rank: number;
  confidencePercent: number | null;
  // How many photos the answer gave the model (its cover when only its text matched): 0 says a card without a picture
  // came so from the server, not from the browser (feedback item 12, docs/requirements.md)
  photos: number;
}

// What narrowed the search: the filters, and the conditions of the text asked to hold («Лише точні збіги»), kept beside
// them in the same column
export type JournalFilters = SearchFilters & { exactConditions?: ExactConditions };

export interface JournalEntry {
  searchId: string;
  userId: number;
  queryText: string | null;
  queryParse: QueryParse | null;
  hasPhoto: boolean;
  photo: Uint8Array | null;
  photoSizeBytes: number | null;
  // The other photos of the same product, each kept as photo is, one over the bound as no bytes, so each lies at the
  // place of its size
  morePhotos: Uint8Array[];
  morePhotoSizes: number[];
  embeddingModel: string;
  filters: JournalFilters;
  resultLimit: number;
  isParseQuery: boolean;
  isConditionPass: boolean;
  // Every search setting it ran with (src/search/settings.ts): what the report of quality by variant groups by
  settings: SearchSettings;
  results: JournalResult[];
  // As the answer said it, of the first pass's lists: false, a list through the index stopped short of its rows or a
  // list was left out. The second pass and the traits give way to a timeout unsaid (src/search/search.ts,
  // keepRankingOnTimeout), so true is not a word on them.
  isComplete: boolean;
  // The lists a timeout left out of the answer's ranking (leftOutLists); empty: none was
  leftOutLists: ListName[];
  tookMs: number;
}

export type JournalWrite = (entry: JournalEntry) => Promise<void>;

export interface SearchJournal {
  // Starts the write and gives back its promise at once: the answer does not wait for it. The entry is made inside, so a
  // fault in making it rejects too and never reaches the search; a rejection is the caller's to log (journalFailure).
  record(make: () => JournalEntry): Promise<void>;
  // Waits for the writes still going: the server calls it before the database closes
  settle(): Promise<void>;
}

// An empty photo in more_photos: one over MAX_JOURNAL_PHOTO_BYTES, its size alone kept
const NOT_KEPT = new Uint8Array();

// The lists an answered search went without: those a timeout left out of its ranking (src/search/search.ts,
// ListTimeout), each once, in the order of LIST_NAMES. A name stands for at least one query of the list: that of one
// photo of several, or of one product, as the search counts it for the confidence. The other timeouts (a count, an
// exact list that went through the index instead) left no list out and stay in the log alone.
function leftOutLists(listTimeouts: ListTimeout[]): ListName[] {
  const leftOut = new Set(listTimeouts.filter(({ outcome }) => outcome === "left-out").map(({ list }) => list));
  return LIST_NAMES.filter((name) => leftOut.has(name));
}

// listTimeouts: what the lists' queries of this search ran past, as the route's log has them
export function journalEntry(searchId: string, userId: number, input: SearchInput, response: SearchResponse,
  settings: SearchSettings, listTimeouts: ListTimeout[]): JournalEntry {
  const photo = input.image?.bytes;
  const morePhotos = (input.moreImages ?? []).map((image) => image.bytes);
  return {
    searchId,
    userId,
    queryText: input.text ?? null,
    queryParse: response.queryParse,
    hasPhoto: photo !== undefined,
    photo: photo && photo.length <= MAX_JOURNAL_PHOTO_BYTES ? photo : null,
    photoSizeBytes: photo?.length ?? null,
    morePhotos: morePhotos.map((bytes) => (bytes.length <= MAX_JOURNAL_PHOTO_BYTES ? bytes : NOT_KEPT)),
    morePhotoSizes: morePhotos.map((bytes) => bytes.length),
    embeddingModel: input.model,
    filters: { ...input.filters, ...(input.exactConditions ? { exactConditions: input.exactConditions } : {}) },
    resultLimit: input.limit,
    isParseQuery: input.parseQuery,
    isConditionPass: Boolean(input.conditionPass),
    settings,
    results: response.results.map((result) => ({
      modelId: result.modelId, rank: result.rank, confidencePercent: result.confidence?.percent ?? null, photos: result.photos.length,
    })),
    isComplete: response.isComplete,
    leftOutLists: leftOutLists(listTimeouts),
    tookMs: response.tookMs,
  };
}

export function createSearchJournal(write: JournalWrite): SearchJournal {
  const pending = new Set<Promise<unknown>>();
  return {
    record(make) {
      const writing = Promise.try(() => write(make()));
      const settled = writing.catch(() => undefined);
      pending.add(settled);
      void settled.then(() => pending.delete(settled));
      return writing;
    },
    async settle() {
      await Promise.all(pending);
    },
  };
}

// The kind of an error of the journal, never its message, which may quote the row (Prisma's validation error prints the
// call with its data: the text, the photo's bytes)
export function journalErrorKind(error: unknown): { type: string; code: string | undefined } {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined;
  return { type: error instanceof Error ? error.name : typeof error, code };
}

// What a failed write logs: the search and the kind of the error
export function journalFailure(searchId: string, error: unknown): Record<string, unknown> {
  return { searchId, error: journalErrorKind(error) };
}
