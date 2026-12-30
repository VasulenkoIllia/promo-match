// The indexes of the names (src/search/name-match.ts), read from the catalogue once for each state of its imports and
// kept in the process: the words of every name and description of the suppliers (17 856 models with a name, 2026-12-09),
// and of each competitor, read by the first search whose scope shows them. A new catalogue run of any source makes the
// next search read them again; until a read ends the searches wait for it, and a read that fails is tried again by the
// next search.
import { SHOWN_LANGUAGES } from "../catalog/shown-texts.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { buildNameIndex, type NameIndex, nameHits, type NameRow } from "./name-match.js";
import { DEFAULT_SCOPE, scopeFilters, type SourceScope } from "./scope.js";
import { type FreshRuns, readPassingModels, type StoreFilters } from "./store.js";

// A failure's message in the log: Prisma's tell the query, never its values
export const FAILURE_CHARS = 300;

// Names and descriptions in the languages the screen shows: names the managers copy from it
const NAMES = Prisma.raw(`ARRAY[${SHOWN_LANGUAGES.map((language) => `m.name->>'${language}'`).join(", ")}]`);
const DESCRIPTIONS = Prisma.raw(`ARRAY[${SHOWN_LANGUAGES.map((language) => `m.description->>'${language}'`).join(", ")}]`);

// Sources read together. The suppliers share one index, as the rule was measured, and each competitor has its own: in one
// index with the suppliers 1700 of their 21 493 German names would find other models, and the names of competitor-a that
// find their product would fall from 74% to 63% beside competitor-b's (2026-12-24).
type NameGroup = Exclude<SourceScope, "all">;

const GROUPS_OF_SCOPE: Record<SourceScope, readonly NameGroup[]> = {
  suppliers: ["suppliers"], competitors: ["competitors"], all: ["suppliers", "competitors"],
};

type SourceNameRow = NameRow & { sourceId: number };

// In pages: Prisma turns a whole answer into rows in one go, and the process serves nobody meanwhile
export const NAME_PAGE = 2000;

async function readNameRows(db: PrismaClient, group: NameGroup): Promise<SourceNameRow[]> {
  const conditions = Prisma.join([...scopeFilters(group), Prisma.sql`m.is_active`,
    Prisma.sql`EXISTS (SELECT 1 FROM variant v WHERE v.model_id = m.id AND v.is_active)`], " AND ");
  const rows: SourceNameRow[] = [];
  for (let afterId = 0; ;) {
    const page = await db.$queryRaw<SourceNameRow[]>`
      SELECT m.id AS "modelId", m.source_id AS "sourceId", ${NAMES} AS "names", ${DESCRIPTIONS} AS "descriptions"
      FROM product_model m JOIN source s ON s.id = m.source_id
      WHERE ${conditions} AND m.id > ${afterId}
      ORDER BY m.id LIMIT ${NAME_PAGE}`;
    rows.push(...page);
    const last = page.at(-1);
    if (!last || page.length < NAME_PAGE) return rows;
    afterId = last.modelId;
  }
}

async function readIndexes(db: PrismaClient, group: NameGroup): Promise<NameIndex[]> {
  const rows = await readNameRows(db, group);
  const together = group === "suppliers" ? [rows] : [...Map.groupBy(rows, (row) => row.sourceId).values()];
  const indexes: NameIndex[] = [];
  for (const each of together) indexes.push(await buildNameIndex(each));
  return indexes;
}

export class NameIndexCache {
  #kept = new Map<NameGroup, { key: string; indexes: Promise<NameIndex[]> }>();

  // The indexes of the sources the scope shows
  async read(db: PrismaClient, freshRuns: FreshRuns, scope: SourceScope = DEFAULT_SCOPE): Promise<NameIndex[]> {
    return (await Promise.all(GROUPS_OF_SCOPE[scope].map((group) => this.#readGroup(db, freshRuns, group)))).flat();
  }

  #readGroup(db: PrismaClient, freshRuns: FreshRuns, group: NameGroup): Promise<NameIndex[]> {
    // A source's id is an integer key, which an object keeps in ascending order: the same state, the same key
    const key = JSON.stringify(freshRuns);
    const kept = this.#kept.get(group);
    if (kept?.key === key) return kept.indexes;
    const indexes = readIndexes(db, group);
    this.#kept.set(group, { key, indexes });
    indexes.catch(() => {
      if (this.#kept.get(group)?.indexes === indexes) this.#kept.delete(group);
    });
    return indexes;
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

// The models the text names that pass the search's filters, in the order nameHits gives; at most its limit of each index
export async function readNameHits(db: PrismaClient, cache: NameIndexCache, text: string, filters: StoreFilters,
  freshRuns: FreshRuns): Promise<number[]> {
  const found = (await cache.read(db, freshRuns, filters.scope)).flatMap((index) => nameHits(index, text));
  if (!found.length) return [];
  const passing = new Set(await readPassingModels(db, found, filters, freshRuns));
  return found.filter((modelId) => passing.has(modelId));
}
