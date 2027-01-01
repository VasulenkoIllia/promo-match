import { describe, expect, it } from "vitest";

import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { SearchTimedOut } from "./errors.js";
import {
  countCandidates, countCandidatesSql, filterOptions, type NearestQuery, nearestPhotosSql, nearestTextsSql,
  readCodeMatches, readNearestPhotos, readNearestTexts, sharedCategoryTree,
} from "./store.js";

describe("nearest queries", () => {
  it("name the model's partial index and cast as literals and pass the vector and filters as parameters", () => {
    const sql = nearestPhotosSql({
      model: "voyage-multimodal-3.5/1024", vector: [0.25, -0.5], limit: 288, freshRuns: { 1: 8, 2: 11 }, scan: "index",
      filters: { sources: ["axpol"], categories: [{ source: "axpol", path: ["DRINKWARE"] }], minStock: 500 },
    });
    expect(sql.text).toContain("e.embedding_model = 'voyage-multimodal-3.5/1024'");
    expect(sql.text).toContain("e.embedding::halfvec(1024) <=> $1::halfvec(1024)");
    // The sources as an array: a function over jsonb counts as 100 rows to the planner, which then reads the source last
    expect(sql.text).toMatch(/s\.code = ANY\(\$\d+::text\[\]\)/);
    expect(sql.values).toEqual(["[0.25,-0.5]", 3, 3, ["axpol"], '[{"source":"axpol","path":["DRINKWARE"]}]', '{"1":8,"2":11}', 500, 288]);
  });

  it("hold the stock and the supplier's marks to one active variant, the marks as a parameter", () => {
    const query: NearestQuery = {
      model: "gemini-embedding-2/1536", vector: [1], limit: 100, freshRuns: {}, scan: "exact",
      filters: { minStock: 10, offers: ["promotion", "sale"] },
    };
    const sql = nearestTextsSql(query);
    expect(sql.text.match(/EXISTS \(SELECT 1 FROM variant v /g)).toHaveLength(1);
    expect(sql.text).toMatch(/st\.in_stock >= \$\d+\)\s+AND v\.offer = ANY\(\$\d+::offer_kind\[\]\)\)/);
    expect(sql.values).toContainEqual(["promotion", "sale"]);
    expect(nearestTextsSql({ ...query, filters: {} }).text).not.toContain("v.offer");
  });

  it("read every active photo of a model with «Усі фото товару», and its 3 in the search otherwise", () => {
    const query: NearestQuery = { model: "gemini-embedding-2/1536", vector: [1], limit: 1000, freshRuns: {}, filters: {}, scan: "index" };
    const three = nearestPhotosSql(query);
    expect(three.text).toContain("coalesce(p.search_rank, 0) <");
    expect(three.text).toContain("pv.position <");
    const all = nearestPhotosSql({ ...query, isAllPhotos: true });
    expect(all.text).toContain("p.is_active AND m.is_active");
    expect(all.text).not.toContain("search_rank");
    expect(all.text).not.toContain("photo_variant");
    expect(countCandidatesSql("photo", { ...query, isAllPhotos: true }, 5000).text).not.toContain("search_rank");
  });

  it("take the shared categories as the ids of their categories, by a supplier model's whole path or a competitor's own", () => {
    const sql = nearestTextsSql({
      model: "gemini-embedding-2/1536", vector: [1], limit: 100, freshRuns: {}, filters: { sharedCategoryIds: [4, 7] },
      scan: "index",
    });
    expect(sql.text).toContain("sc.source_id = m.source_id AND sc.path = m.category->'en'");
    expect(sql.text).toContain("sc.category_id = ANY($2::integer[])");
    expect(sql.text).not.toContain("model_category");
    expect(sql.values).toEqual(["[1]", [4, 7], 100]);
    const competitors = nearestTextsSql({
      model: "gemini-embedding-2/1536", vector: [1], limit: 100, freshRuns: {}, scan: "index",
      filters: { scope: "competitors", sharedCategoryIds: [4, 7] },
    });
    expect(competitors.text).toContain("m.id IN (SELECT mc.model_id FROM model_category mc WHERE true AND mc.category_id = ANY($2::integer[]))");
    expect(competitors.text).not.toContain("source_category");
    const all = nearestTextsSql({
      model: "gemini-embedding-2/1536", vector: [1], limit: 100, freshRuns: {}, scan: "index",
      filters: { scope: "all", sharedCategoryIds: [4, 7] },
    });
    expect(all.text).toContain("(m.source_id, m.category->'en') IN (SELECT sc.source_id, sc.path FROM source_category sc");
    expect(all.text).toContain("OR m.id IN (SELECT mc.model_id FROM model_category mc");
    expect(all.values).toEqual(["[1]", [4, 7], [4, 7], 100]);
  });

  it("let no model pass a shared category filter that resolved to no category", () => {
    const sql = nearestTextsSql({
      model: "gemini-embedding-2/1536", vector: [1], limit: 100, freshRuns: {}, filters: { sharedCategoryIds: [] },
      scan: "index",
    });
    expect(sql.text).toContain("FROM source_category sc");
    expect(sql.values).toEqual(["[1]", [], 100]);
  });

  it("leave out the filters not asked for", () => {
    const sql = nearestTextsSql({
      model: "gemini-embedding-2/1536", vector: [1], limit: 100, filters: {}, freshRuns: {}, scan: "index",
    });
    expect(sql.text).toContain("t.embedding::halfvec(1536) <=> $1::halfvec(1536)");
    expect(sql.text).not.toContain("jsonb_to_recordset");
    expect(sql.text).not.toContain("source_category");
    expect(sql.text).not.toContain("in_stock");
    expect(sql.values).toEqual(["[1]", 100]);
  });

  it("read a text variant's vectors only for the model that made them, and photos always of the model", () => {
    const query: NearestQuery = {
      model: "gemini-embedding-2/1536", textVariant: "gemini-embedding-2-brand-free/1536", vector: [1], limit: 100,
      filters: {}, freshRuns: {}, scan: "exact",
    };
    expect(nearestTextsSql(query).text).toContain("t.embedding_model = 'gemini-embedding-2-brand-free/1536'");
    expect(nearestTextsSql(query).text).toContain("t.embedding::halfvec(1536) <=> $1::halfvec(1536)");
    expect(countCandidatesSql("text", query, 20_000).text).toContain("t.embedding_model = 'gemini-embedding-2-brand-free/1536'");
    expect(nearestPhotosSql(query).text).toContain("e.embedding_model = 'gemini-embedding-2/1536'");
    expect(() => nearestTextsSql({ ...query, model: "voyage-multimodal-3.5/1024" })).toThrow("not text vectors of");
  });

  it("order an index list by the distance the index has, and rank every candidate of an exact one", () => {
    const query: NearestQuery = {
      model: "gemini-embedding-2/1536", vector: [1], limit: 288, freshRuns: {}, filters: { sharedCategoryIds: [4] },
      scan: "index",
    };
    expect(nearestPhotosSql(query).text).not.toContain("WITH");
    const exact = nearestPhotosSql({ ...query, scan: "exact" });
    expect(exact.text).toMatch(/WITH candidates AS MATERIALIZED \(SELECT p\.model_id[\s\S]*\)\s+SELECT \* FROM candidates ORDER BY distance LIMIT \$\d+$/);
    // The candidates themselves have no order, so nothing in them can go through the HNSW index
    expect(exact.text.match(/ORDER BY/g)).toHaveLength(1);
    expect(exact.values).toEqual(["[1]", 3, 3, [4], 288]);
  });

  it("read the scope's sources: the suppliers' when left out, the competitors', or all", () => {
    const query: NearestQuery = { model: "gemini-embedding-2/1536", vector: [1], limit: 100, freshRuns: {}, filters: {}, scan: "index" };
    expect(nearestTextsSql(query).text).toContain("s.kind = 'supplier'");
    expect(nearestTextsSql({ ...query, filters: { scope: "competitors" } }).text).toContain("s.kind = 'competitor'");
    expect(nearestPhotosSql({ ...query, filters: { scope: "all" } }).text).not.toContain("s.kind");
  });
});

describe("readCodeMatches", () => {
  const row = { key: "1144817", modelId: 7, label: "competitor-a 1144817", isModelCode: true, isCompetitorCode: true, pairedModelId: null };
  const recordingDb = () => {
    const reads: string[] = [];
    const db = {
      $queryRaw: (strings: readonly string[], ...values: unknown[]) => {
        reads.push(new Prisma.Sql(strings, values).sql);
        return Promise.resolve([row, { ...row, modelId: 30, label: "competitor-a 5", isCompetitorCode: false, pairedModelId: 9 }]);
      },
    } as unknown as PrismaClient;
    return { db, reads };
  };

  it("reads the suppliers' codes alone in their scope, and when no scope is given", async () => {
    const { db, reads } = recordingDb();
    await readCodeMatches(db, ["1144817"]);
    await readCodeMatches(db, ["1144817"], "suppliers");
    expect(reads.map((sql) => sql.match(/AND s\.kind = 'supplier'/g)?.length)).toEqual([2, 2]);
  });

  it("reads the competitors' numbers and articles too in a scope that shows them", async () => {
    const { db, reads } = recordingDb();
    await readCodeMatches(db, ["1144817"], "competitors");
    await readCodeMatches(db, ["1144817"], "all");
    expect(reads.map((sql) => sql.includes("s.kind = 'supplier'"))).toEqual([false, false]);
  });

  it("tells a competitor's own number from a supplier's code its page gives", async () => {
    const matches = await readCodeMatches(recordingDb().db, ["1144817"], "all");
    expect(matches.get("1144817")).toEqual([
      { key: "1144817", modelId: 7, label: "competitor-a 1144817", isModelCode: true, isCompetitorCode: true },
      { key: "1144817", modelId: 30, label: "competitor-a 5", isModelCode: true, pairedModelId: 9 },
    ]);
  });
});

describe("countCandidates", () => {
  const query = { model: "voyage-multimodal-3.5/1024" as const, freshRuns: {}, filters: { sources: ["axpol"] } };

  it("counts a list's candidates under the same filters, stopping one past the limit asked", () => {
    const photos = countCandidatesSql("photo", query, 2880);
    expect(photos.text).toContain("FROM photo_embedding e");
    expect(photos.text).toContain("e.embedding_model = 'voyage-multimodal-3.5/1024'");
    expect(photos.text).toMatch(/LIMIT \$\d+\) c$/);
    expect(photos.values).toEqual([3, 3, ["axpol"], 2881]);
    expect(countCandidatesSql("text", query, 1000).text).toContain("FROM text_embedding t");
  });

  it("reads the count with a statement timeout and no parallel workers, and refuses an answer without one", async () => {
    const sent: Prisma.Sql[][] = [];
    const db = (answer: unknown[]) => ({
      $queryRaw: (sql: Prisma.Sql) => sql,
      $transaction: (parts: Prisma.Sql[]) => {
        sent.push(parts);
        return Promise.resolve([[], answer]);
      },
    }) as unknown as PrismaClient;
    await expect(countCandidates(db([{ candidates: 12 }]), "text", query, 1000)).resolves.toBe(12);
    // The settings hold for their transaction alone, so they go in one with the count, ahead of it
    expect(sent[0]).toHaveLength(2);
    const [settings, count] = sent[0] ?? [];
    expect(settings?.text).toContain("statement_timeout");
    // Counts at once with parallel workers ran the database out of its shared memory, as exact lists did
    expect(settings?.text).toContain("set_config('max_parallel_workers_per_gather', '0', true)");
    expect(settings?.text).not.toContain("hnsw");
    expect(count?.text).toContain("FROM text_embedding t");
    await expect(countCandidates(db([]), "text", query, 1000)).rejects.toThrow("the count of text candidates returned");
  });
});

describe("readNearestPhotos and readNearestTexts", () => {
  const query: NearestQuery = {
    model: "gemini-embedding-2/1536", vector: [1], limit: 100, filters: {}, freshRuns: {}, scan: "index",
  };
  // Keeps the settings each list's transaction sends ahead of its query
  const settingsDb = (settings: Prisma.Sql[]) => ({
    $queryRaw: (sql: Prisma.Sql) => sql,
    $transaction: ([first]: Prisma.Sql[]) => {
      if (first) settings.push(first);
      return Promise.resolve([[], []]);
    },
  }) as unknown as PrismaClient;

  it("lets an exact list sort, and keeps the index settings for an index list", async () => {
    const settings: Prisma.Sql[] = [];
    const db = settingsDb(settings);
    await readNearestPhotos(db, query);
    await readNearestPhotos(db, { ...query, scan: "exact" });
    const [index, exact] = settings;
    expect(index?.text).toContain("set_config('enable_sort', 'off', true)");
    // Both bounds of the scan are the code's own. The memory is at pgvector's default: with twice as much a list on prod
    // read twice the index pages from disk and ran past its statement_timeout (2026-12-08)
    expect(index?.text).toContain("set_config('hnsw.max_scan_tuples', $2, true)");
    expect(index?.text).toContain("set_config('hnsw.scan_mem_multiplier', $3, true)");
    expect(index?.values.slice(0, 3)).toEqual(["100", "40000", "1"]);
    expect(exact?.text).not.toContain("enable_sort");
    expect(exact?.text).not.toContain("hnsw");
    expect(exact?.text).toContain("statement_timeout");
    // Exact lists at once with parallel workers ran the database out of its shared memory
    expect(exact?.text).toContain("set_config('max_parallel_workers_per_gather', '0', true)");
    expect(index?.text).not.toContain("max_parallel_workers_per_gather");
  });
  it("scans the texts' index as wide as pgvector lets it, the photos' as wide as the rows asked", async () => {
    const settings: Prisma.Sql[] = [];
    const db = settingsDb(settings);
    await readNearestTexts(db, query);
    await readNearestPhotos(db, { ...query, limit: 288 });
    await readNearestTexts(db, { ...query, scan: "exact" });
    const [texts, photos, exactTexts] = settings;
    // At 100 the index passed over near texts of short queries: 97.7% of the exact top 100 against 99.7% (2026-12-08)
    expect(texts?.text).toContain("set_config('hnsw.ef_search', $1, true)");
    expect(texts?.values[0]).toBe("1000");
    expect(photos?.values[0]).toBe("288");
    expect(exactTexts?.text).not.toContain("hnsw");
  });
  const failingDb = (error: Error) => ({
    $queryRaw: (sql: Prisma.Sql) => sql, $transaction: () => Promise.reject(error),
  }) as unknown as PrismaClient;

  it("says a query past its statement timeout timed out, and passes other database errors on", async () => {
    const timedOut = new Prisma.PrismaClientKnownRequestError("canceling statement due to statement timeout", {
      code: "P2010", clientVersion: "7.10.0", meta: { driverAdapterError: { cause: { originalCode: "57014" } } },
    });
    await expect(readNearestPhotos(failingDb(timedOut), query)).rejects.toThrow(SearchTimedOut);
    const missing = new Error("relation photo does not exist");
    await expect(readNearestPhotos(failingDb(missing), query)).rejects.toBe(missing);
  });

  // Prod answered 500 to such a search (2027-01-01): Prisma had closed the transaction before the query's timeout came back
  it("says a query timed out when its transaction expired first, and passes on one that never began", async () => {
    const transactionError = (meta?: Record<string, unknown>) =>
      new Prisma.PrismaClientKnownRequestError("Transaction API error", { code: "P2028", clientVersion: "7.10.0", ...(meta ? { meta } : {}) });
    const expired = transactionError({ operation: "rollback", timeout: 5000, timeTaken: 5871 });
    const read = readNearestPhotos(failingDb(expired), query);
    await expect(read).rejects.toThrow(SearchTimedOut);
    await expect(read).rejects.toThrow("5871 ms");
    const notBegun = transactionError();
    await expect(readNearestPhotos(failingDb(notBegun), query)).rejects.toBe(notBegun);
  });
});

describe("sharedCategoryTree", () => {
  const name = (en: string) => ({ uk: en, en });

  it("puts the categories under their groups, which count their models", () => {
    expect(sharedCategoryTree([
      { code: "bags", groupCode: null, name: name("Bags"), models: 0, competitorModels: 0 },
      { code: "drinkware", groupCode: null, name: name("Drinkware"), models: 0, competitorModels: 0 },
      { code: "bags.backpacks", groupCode: "bags", name: name("Backpacks"), models: 250, competitorModels: 7 },
      { code: "drinkware.mugs", groupCode: "drinkware", name: name("Mugs"), models: 94, competitorModels: 5 },
      { code: "drinkware.bottles", groupCode: "drinkware", name: name("Bottles"), models: 0, competitorModels: 2 },
      { code: "kids.plush", groupCode: "kids", name: name("Plush"), models: 3, competitorModels: 0 },
    ])).toEqual([
      { code: "bags", name: name("Bags"), models: 250, competitorModels: 7, categories: [
        { code: "bags.backpacks", name: name("Backpacks"), models: 250, competitorModels: 7 },
      ] },
      { code: "drinkware", name: name("Drinkware"), models: 94, competitorModels: 7, categories: [
        { code: "drinkware.mugs", name: name("Mugs"), models: 94, competitorModels: 5 },
        { code: "drinkware.bottles", name: name("Bottles"), models: 0, competitorModels: 2 },
      ] },
    ]);
  });
});

describe("filterOptions", () => {
  const name = (en: string) => ({ uk: en, en });

  it("counts the paths' models into their categories by kind, and lists the suppliers' paths without one", () => {
    const options = filterOptions([{ code: "axpol", name: "Axpol", kind: "supplier", hasStock: true }], [
      { id: 1, code: "drinkware", groupCode: null, name: name("Drinkware") },
      { id: 2, code: "drinkware.mugs", groupCode: "drinkware", name: name("Mugs") },
    ], [
      { source: "axpol", kind: "supplier", path: ["DRINKWARE", "ceramic mugs"], categoryId: 2, models: 24 },
      { source: "axpol", kind: "supplier", path: ["DRINKWARE", "other mugs"], categoryId: 2, models: 16 },
      { source: "axpol", kind: "supplier", path: ["DRINKWARE", "drinking jars"], categoryId: null, models: 1 },
      { source: "axpol", kind: "supplier", path: null, categoryId: null, models: 2 },
      { source: "competitor-a", kind: "competitor", path: null, categoryId: 2, models: 9 },
      { source: "competitor-a", kind: "competitor", path: null, categoryId: null, models: 4 },
    ]);
    expect(options.sharedCategories).toEqual([
      { code: "drinkware", name: name("Drinkware"), models: 40, competitorModels: 9, categories: [
        { code: "drinkware.mugs", name: name("Mugs"), models: 40, competitorModels: 9 },
      ] },
    ]);
    expect(options.categories.map((row) => row.path)).toEqual([
      ["DRINKWARE", "ceramic mugs"], ["DRINKWARE", "other mugs"], ["DRINKWARE", "drinking jars"],
    ]);
    expect(options.unmappedCategories).toEqual([
      { source: "axpol", path: ["DRINKWARE", "drinking jars"], models: 1 }, { source: "axpol", path: [], models: 2 },
    ]);
  });
});

describe("the hard filters of facts", () => {
  const sqlOf = (filters: Parameters<typeof countCandidatesSql>[1]["filters"]) =>
    countCandidatesSql("text", { model: "gemini-embedding-2/1536", filters, freshRuns: {} }, 10);

  it("adds nothing when none is asked for", () => {
    expect(sqlOf({}).sql).not.toMatch(/volume_ml|materials|sizes_cm/);
  });

  it("bounds the capacity, which an unknown one does not pass", () => {
    const query = sqlOf({ volumeMl: { min: 400, max: 900 } });
    expect(query.sql).toContain("m.volume_ml >=");
    expect(query.sql).toContain("m.volume_ml <=");
    expect(query.values).toEqual(expect.arrayContaining([400, 900]));
  });

  it("compares the first material with the asked one and its kinds", () => {
    const query = sqlOf({ materials: ["plastic"] });
    expect(query.sql).toContain("m.materials[1] = ANY(");
    const related = query.values.find(Array.isArray) as string[];
    expect(related).toEqual(expect.arrayContaining(["plastic", "tritan", "pet", "nonwoven"]));
    expect(related).not.toContain("stainless-steel");
  });

  it("lets no broader material stand for the asked one: a model that says only metal confirms no stainless steel", () => {
    const query = sqlOf({ materials: ["stainless-steel"] });
    expect(query.values.find(Array.isArray)).toEqual(["stainless-steel"]);
  });

  it("lets no imitation stand for leather", () => {
    const query = sqlOf({ materials: ["leather"] });
    expect(query.values.find(Array.isArray)).toEqual(["leather"]);
  });

  it("casts the capacity's bounds, or a bound with room around an exact number does not fit the integer column", () => {
    expect(sqlOf({ volumeMl: { min: 112.5, max: 137.5 } }).sql).toMatch(/m\.volume_ml >= \?::numeric[\s\S]*m\.volume_ml <= \?::numeric/);
  });

  it("compares sides longest first, and asks for a known size", () => {
    const query = sqlOf({ sizeCm: { min: [35, 30] } });
    expect(query.sql).toContain("cardinality(m.sizes_cm) > 0");
    expect(query.sql.match(/m\.sizes_cm\[/g)).toHaveLength(4);
    expect(query.values).toEqual(expect.arrayContaining([35, 30]));
  });
});
