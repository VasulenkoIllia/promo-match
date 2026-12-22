// The index of the names (src/search/name-match.ts), read from the catalogue once for each state of its imports and kept
// in the process: the words of every name and description of the suppliers (17 856 models with a name, 2026-12-09). A new catalogue
// run of any source makes the next search read it again; until a read ends the searches wait for it, and a read that
// fails is tried again by the next search.
import { SHOWN_LANGUAGES } from "../catalog/shown-texts.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { buildNameIndex, type NameIndex, nameHits, type NameRow } from "./name-match.js";
import { type FreshRuns, readPassingModels, type StoreFilters } from "./store.js";

// A failure's message in the log: Prisma's tell the query, never its values
export const FAILURE_CHARS = 300;

// Names and descriptions in the languages the screen shows: names the managers copy from it. The suppliers alone, as the
// rule was measured: a competitor's name is its own and its descriptions say little.
const NAMES = Prisma.raw(`ARRAY[${SHOWN_LANGUAGES.map((language) => `m.name->>'${language}'`).join(", ")}]`);
const DESCRIPTIONS = Prisma.raw(`ARRAY[${SHOWN_LANGUAGES.map((language) => `m.description->>'${language}'`).join(", ")}]`);

async function readNameRows(db: PrismaClient): Promise<NameRow[]> {
  return db.$queryRaw<NameRow[]>`
    SELECT m.id AS "modelId", ${NAMES} AS "names", ${DESCRIPTIONS} AS "descriptions"
    FROM product_model m JOIN source s ON s.id = m.source_id
    WHERE s.kind = 'supplier' AND m.is_active AND EXISTS (SELECT 1 FROM variant v WHERE v.model_id = m.id AND v.is_active)`;
}

export class NameIndexCache {
  #key: string | undefined;
  #index: Promise<NameIndex> | undefined;

  read(db: PrismaClient, freshRuns: FreshRuns): Promise<NameIndex> {
    // A source's id is an integer key, which an object keeps in ascending order: the same state, the same key
    const key = JSON.stringify(freshRuns);
    if (this.#index && this.#key === key) return this.#index;
    const index = readNameRows(db).then(buildNameIndex);
    this.#key = key;
    this.#index = index;
    index.catch(() => {
      if (this.#index === index) this.#index = undefined;
    });
    return index;
  }
}

export interface NameMatch {
  modelIds: number[];
  // Why the read failed: the search goes on without the match, which only moves places, and the log says so
  failure?: string;
}

export const NO_NAME_MATCH: NameMatch = { modelIds: [] };

// A failed read leaves the search its own order, as a feature check that fails (src/search/feature-check.ts)
export function readNameMatch(db: PrismaClient, cache: NameIndexCache, text: string, filters: StoreFilters,
  freshRuns: FreshRuns): Promise<NameMatch> {
  return readNameHits(db, cache, text, filters, freshRuns).then((modelIds) => ({ modelIds }),
    (error: unknown) => ({ modelIds: [], failure: error instanceof Error ? error.message.slice(0, FAILURE_CHARS) : String(error) }));
}

// The models the text names that pass the search's filters, in the order nameHits gives
export async function readNameHits(db: PrismaClient, cache: NameIndexCache, text: string, filters: StoreFilters,
  freshRuns: FreshRuns): Promise<number[]> {
  const found = nameHits(await cache.read(db, freshRuns), text);
  if (!found.length) return [];
  const passing = new Set(await readPassingModels(db, found, filters, freshRuns));
  return found.filter((modelId) => passing.has(modelId));
}
