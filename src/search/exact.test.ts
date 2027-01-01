import { describe, expect, it } from "vitest";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { CONDITION_KEYS, exactMatch, exactSize, type ModelFacts, nearConditions, NO_CONDITIONS, NO_FACTS } from "./conditions.js";
import { type ExactFilter, isUnconfirmed, namedConditions, oneProductConditions, withExact } from "./exact.js";
import { exactSql, pricedModelsSql } from "./exact-sql.js";
import { conditionCountsSql, holdToConditions, keepConfirmed, readConditionCounts, readHiddenCount, unconfirmedSql } from "./exact-store.js";
import type { Conditions } from "./query-parse-contract.js";
import type { CandidateQuery } from "./store.js";

const facts = (fields: Partial<ModelFacts>): ModelFacts => ({ ...NO_FACTS, ...fields });
const asked = (fields: Partial<Conditions>): Conditions => ({ ...NO_CONDITIONS, ...fields });
const volume = (min: number | null, max: number | null) => asked({ volumeMl: { min, max } });
const sized = (min: number[], max: number[] = min) => asked({ sizeCm: { min, max } });

describe("exactMatch", () => {
  const ofVolume = (conditions: Conditions, volumeMl: number | null) => exactMatch(conditions, facts({ volumeMl })).volumeMl;
  const ofSize = (conditions: Conditions, sizesCm: number[]) => exactMatch(conditions, facts({ sizesCm })).sizeCm;

  it("takes a number said exactly as that number alone", () => {
    expect([500, 499, 501, 480].map((each) => ofVolume(volume(500, 500), each))).toEqual(["fits", "against", "against", "against"]);
    expect(exactMatch(asked({ sheets: { min: 80, max: 80 }, gsm: { min: 140, max: 140 } }), facts({ sheets: 80, gsm: 145 })))
      .toMatchObject({ sheets: "fits", gsm: "against" });
  });

  it("holds the bounds of from, up to and a range strictly, the bounds themselves within", () => {
    expect([600, 650, 599, 651].map((each) => ofVolume(volume(600, 650), each))).toEqual(["fits", "fits", "against", "against"]);
    expect([250, 249].map((each) => ofVolume(volume(250, null), each))).toEqual(["fits", "against"]);
    expect([300, 301].map((each) => ofVolume(volume(null, 300), each))).toEqual(["fits", "against"]);
  });

  it("gives a size said exactly 10% of room each way, and its bounds none", () => {
    expect(exactSize({ min: [21, 14.8], max: [21, 14.8] })).toEqual({ min: [18.9, 13.32], max: [23.1, 16.28] });
    expect([[21, 14], [23.1, 14.8], [23.2, 14.8], [21, 13.3]].map((sides) => ofSize(sized([21, 14.8]), sides)))
      .toEqual(["fits", "fits", "against", "against"]);
    expect([[40, 35], [40.1, 35]].map((sides) => ofSize(sized([35, 30], [40, 35]), sides))).toEqual(["fits", "against"]);
  });

  it("finds one side asked among all of the product's: a mug 12 high and 8 across is 8 cm across", () => {
    expect(ofSize(sized([8]), [12, 8])).toBe("fits");
    expect(ofSize(sized([8]), [12, 11])).toBe("against");
    expect(ofSize(sized([45, 35]), [45, 35, 10])).toBe("fits");
  });

  it("holds an upper bound alone to the longest side: up to 15 cm is no bag 30 cm wide", () => {
    expect(ofSize(sized([], [15]), [14, 9])).toBe("fits");
    expect(ofSize(sized([], [15]), [30, 9])).toBe("against");
  });

  it("leaves a size unknown only for want of a side: the sides stated could all be those asked", () => {
    expect(ofSize(sized([21, 14.8]), [21])).toBe("unknown");
    expect(ofSize(sized([29.7, 21]), [25])).toBe("against");
    expect(ofSize(sized([21, 14.8]), [21, 20, 3])).toBe("against");
    expect(ofSize(sized([], [40, 30]), [38])).toBe("unknown");
    expect(ofSize(sized([], [40, 30]), [45])).toBe("against");
  });

  it("confirms nothing the catalogue does not say, nor denies it", () => {
    const every: Conditions = {
      ...volume(500, 500), materials: ["cotton"], sizeCm: { min: [35], max: [] }, printTechniques: ["laser"],
      sheets: { min: 80, max: 80 }, gsm: { min: 140, max: null }, priceEur: { min: null, max: 10 },
    };
    expect(exactMatch(every, NO_FACTS)).toEqual({
      volumeMl: "unknown", materials: "unknown", sizeCm: "unknown", printTechniques: "unknown", sheets: "unknown", gsm: "unknown",
      priceEur: "unknown",
    });
    expect(Object.values(exactMatch(NO_CONDITIONS, facts({ volumeMl: 500 })))).toEqual(CONDITION_KEYS.map(() => null));
  });
});

describe("nearConditions", () => {
  it("names what a card calls fitting and the exact conditions leave out", () => {
    expect(nearConditions(volume(500, 500), facts({ volumeMl: 480 }))).toEqual(["volumeMl"]);
    expect(nearConditions(volume(500, 500), facts({ volumeMl: 500 }))).toEqual([]);
    expect(nearConditions(volume(500, 500), facts({ volumeMl: 900 }))).toEqual([]);
    expect(nearConditions(volume(500, 500), NO_FACTS)).toEqual([]);
    // 15% off is near for a size, 10% exact
    expect(nearConditions(sized([40, 30]), facts({ sizesCm: [46, 30] }))).toEqual(["sizeCm"]);
    expect(nearConditions(sized([40, 30]), facts({ sizesCm: [44, 30] }))).toEqual([]);
  });
});

describe("the conditions of a query", () => {
  const spec = asked({ volumeMl: { min: 600, max: 650 }, materials: ["stainless-steel"], printTechniques: [], gsm: null });

  it("names those the text gives, in the order the screen shows them", () => {
    expect(namedConditions(spec)).toEqual(["volumeMl", "materials"]);
    expect(namedConditions(NO_CONDITIONS)).toEqual([]);
  });

  it("belong to a query about one product alone", () => {
    expect(oneProductConditions([spec])).toBe(spec);
    expect(oneProductConditions([spec, NO_CONDITIONS])).toBeNull();
    expect(oneProductConditions([])).toBeNull();
  });

  it("are held all, or those listed that the text names, and nothing otherwise", () => {
    const filters = { minStock: 10 };
    expect(withExact(filters, "all", spec)).toEqual({ ...filters, exact: { conditions: spec, keys: ["volumeMl", "materials"] } });
    expect(withExact(filters, ["materials", "gsm"], spec).exact?.keys).toEqual(["materials"]);
    for (const [exact, conditions] of [[undefined, spec], ["all", NO_CONDITIONS], ["all", null], [["gsm" as const], spec]] as const) {
      expect(withExact(filters, exact && exact !== "all" ? [...exact] : exact, conditions)).toBe(filters);
    }
  });

  it("leave a model unconfirmed for want of data only when nothing known goes against them", () => {
    const held: ExactFilter = { conditions: spec, keys: ["volumeMl", "materials"] };
    expect(isUnconfirmed(held, facts({ volumeMl: 620 }))).toBe(true);
    expect(isUnconfirmed(held, facts({ volumeMl: 500 }))).toBe(false);
    expect(isUnconfirmed(held, facts({ volumeMl: 620, materials: ["stainless-steel"] }))).toBe(false);
    // Near the bound is against it here, though a card would say near
    expect(isUnconfirmed({ conditions: volume(500, 500), keys: ["volumeMl"] }, facts({ volumeMl: 480 }))).toBe(false);
  });
});

describe("exactSql", () => {
  const sqlOf = (conditions: Conditions, keys: ExactFilter["keys"]) => exactSql({ conditions, keys });

  it("holds the bounds as parameters, each condition of the list and no other", () => {
    const sql = sqlOf({ ...volume(600, 650), materials: ["cotton"], gsm: { min: 140, max: null } }, ["volumeMl", "gsm"]);
    expect(sql.text).toBe("((m.volume_ml >= $1::numeric AND m.volume_ml <= $2::numeric) AND (m.gsm >= $3::numeric))");
    expect(sql.values).toEqual([600, 650, 140]);
  });

  it("takes a material by the first one of a model, a kind of it included", () => {
    const sql = sqlOf(asked({ materials: ["metal"] }), ["materials"]);
    expect(sql.text).toContain("m.materials[1] = ANY($1::text[])");
    expect(sql.values[0]).toEqual(expect.arrayContaining(["metal", "stainless-steel"]));
  });

  it("looks for the sides asked among all of a model's, one after another, an upper bound alone by the longest", () => {
    const sql = sqlOf(sized([45, 35]), ["sizeCm"]);
    expect(sql.text).toContain("side_1.place > side_0.place");
    expect(sql.values).toEqual([40.5, 49.5, 31.5, 38.5]);
    expect(sqlOf(sized([], [15]), ["sizeCm"]).text).toBe("((m.sizes_cm[$1::integer] <= $2::numeric))");
  });
});

describe("a price as SQL", () => {
  const upTo10 = asked({ priceEur: { min: null, max: 10 } });

  it("takes the lowest primary price in euro of a model's active variants, as its card does, in the sources of the scope", () => {
    const sql = pricedModelsSql({ min: 5, max: 10 });
    expect(sql.text).toContain("pr.is_primary AND pr.is_active AND pr.currency = 'EUR'");
    expect(sql.text).toContain("s.kind = 'supplier' AND v.is_active");
    expect(sql.text).toMatch(/GROUP BY v\.model_id HAVING min\(pr\.amount\) >= \$1::numeric AND min\(pr\.amount\) <= \$2::numeric$/);
    expect(sql.values).toEqual([5, 10]);
    expect(pricedModelsSql({ min: null, max: 10 }, "all").text).not.toContain("s.kind");
  });

  it("holds the lists to the models read for it, and never runs without them", () => {
    const held = exactSql({ conditions: upTo10, keys: ["priceEur"], pricedModelIds: [3, 7] });
    expect([held.text, held.values]).toEqual(["(((m.id + 0) = ANY($1::integer[])))", [[3, 7]]]);
    expect(() => exactSql({ conditions: upTo10, keys: ["priceEur"] })).toThrow("the models read for it");
  });
});

interface StoreAnswers {
  counts?: { models: number[]; together: number } | Error;
  categoryIds?: number[];
  // The models of those categories the conditions held do not confirm
  unconfirmed?: number[] | Error;
  known?: Record<number, Partial<ModelFacts>>;
  passing?: number[];
  // The models of the price asked
  priced?: number[] | Error;
}

function fakeDb({ counts, categoryIds = [], unconfirmed = [], known = {}, passing = [], priced = [] }: StoreAnswers) {
  const reads: Prisma.Sql[] = [];
  const answer = (sql: string): unknown[] | Error => {
    if (sql.includes("HAVING min(pr.amount)")) return priced instanceof Error ? priced : priced.map((id) => ({ id }));
    if (sql.includes("AS together")) return counts instanceof Error ? counts : counts ? [counts] : [];
    if (sql.includes("IS NOT TRUE")) return unconfirmed instanceof Error ? unconfirmed : unconfirmed.map((id) => ({ id, ...facts(known[id] ?? {}) }));
    if (sql.includes("sc.category_id AS id")) return categoryIds.map((id) => ({ id }));
    if (sql.includes("FROM category g")) return categoryIds.map((categoryId) => ({ code: "drinkware", categoryId }));
    if (sql.includes("m.id = ANY(")) return passing.map((id) => ({ id }));
    return [];
  };
  const db = {
    $queryRaw: (query: readonly string[] | Prisma.Sql, ...values: unknown[]) => {
      const sql = query instanceof Prisma.Sql ? query : new Prisma.Sql(query, values);
      reads.push(sql);
      const rows = answer(sql.sql);
      return rows instanceof Error ? Promise.reject(rows) : Promise.resolve(rows);
    },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  } as unknown as PrismaClient;
  return { db, reads };
}

// A statement past its statement_timeout, as Prisma's pg adapter tells it
const timedOut = () => new Prisma.PrismaClientKnownRequestError("Raw query failed.", {
  code: "P2010", clientVersion: "7.10.0", meta: { driverAdapterError: { cause: { originalCode: "57014" } } },
});
const query: CandidateQuery = { model: "gemini-embedding-2/1536", filters: { sources: ["axpol"] }, freshRuns: {} };
const steel = asked({ volumeMl: { min: 600, max: 650 }, materials: ["stainless-steel"] });
const held: ExactFilter = { conditions: steel, keys: ["volumeMl", "materials"] };

const none = () => undefined;

describe("readConditionCounts", () => {
  it("counts each condition under the user's filters, of the models that have a vector, and how many hold together", async () => {
    const { db } = fakeDb({ counts: { models: [125, 182], together: 24 } });
    expect(await readConditionCounts(db, query, steel, held, none)).toEqual({
      conditions: [{ key: "volumeMl", models: 125, isHeld: true }, { key: "materials", models: 182, isHeld: true }], together: 24,
    });
    const sql = conditionCountsSql(query, steel, ["volumeMl", "materials"], ["volumeMl"]);
    expect(sql.text).toContain("s.code = ANY(");
    expect(sql.text).toContain("FROM text_embedding t WHERE t.model_id = m.id");
  });

  it("says which conditions the results are held to: none with the switch off, the ticked ones otherwise", async () => {
    const isHeld = async (filter: ExactFilter | undefined) =>
      (await readConditionCounts(fakeDb({ counts: { models: [1, 2], together: 1 } }).db, query, steel, filter, none)).conditions.map((each) => each.isHeld);
    expect(await isHeld(undefined)).toEqual([false, false]);
    expect(await isHeld({ ...held, keys: ["materials"] })).toEqual([false, true]);
  });

  it("gives no number when the count fails or runs past its timeout, with the reason for the log, and zero as zero", async () => {
    const reasons: string[] = [];
    const tell = (reason: string) => void reasons.push(reason);
    await readConditionCounts(fakeDb({ counts: new Error("connection lost") }).db, query, steel, held, tell);
    const late = await readConditionCounts(fakeDb({ counts: timedOut() }).db, query, steel, held, tell);
    expect(reasons).toEqual(["connection lost", expect.stringContaining("statement_timeout")]);
    expect(late).toEqual({
      conditions: [{ key: "volumeMl", models: null, isHeld: true }, { key: "materials", models: null, isHeld: true }], together: null,
    });
    expect((await readConditionCounts(fakeDb({ counts: { models: [0, 182], together: 0 } }).db, query, steel, held, none)).together).toBe(0);
  });

  it("reads nothing when the text names no condition", async () => {
    const { db, reads } = fakeDb({});
    expect(await readConditionCounts(db, query, NO_CONDITIONS, undefined, none)).toEqual({ conditions: [], together: null });
    expect(reads).toEqual([]);
  });
});

describe("holdToConditions", () => {
  const cheapSteel = asked({ materials: ["stainless-steel"], priceEur: { min: null, max: 10 } });
  const counts = { models: [182, 40], together: 24 };
  const pricedReads = (reads: Prisma.Sql[]) => reads.filter((sql) => sql.sql.includes("HAVING min(pr.amount)"));

  it("reads the models of a price once, for the results held to it and for the counts", async () => {
    const { db, reads } = fakeDb({ counts, priced: [3, 7] });
    const search = holdToConditions(db, query, "all", Promise.resolve(cheapSteel), none);
    expect((await search.candidates).filters).toEqual({
      ...query.filters, exact: { conditions: cheapSteel, keys: ["materials", "priceEur"], pricedModelIds: [3, 7] },
    });
    expect((await search.counts)?.conditions.map(({ key, models, isHeld }) => [key, models, isHeld]))
      .toEqual([["materials", 182, true], ["priceEur", 40, true]]);
    expect(pricedReads(reads)).toHaveLength(1);
    expect(reads.find((sql) => sql.sql.includes("AS together"))?.values).toContainEqual([3, 7]);
  });

  it("holds nothing without the switch, and waits for no reading of the text then", async () => {
    const never = holdToConditions(fakeDb({}).db, query, undefined, new Promise<null>(() => undefined), none);
    expect(await never.candidates).toEqual(query);
  });

  it("a price whose models could not be read takes the numbers, and fails only a search held to it", async () => {
    const reasons: string[] = [];
    const run = (exact: "all" | ["materials"] | undefined) =>
      holdToConditions(fakeDb({ counts, priced: timedOut() }).db, query, exact, Promise.resolve(cheapSteel), (reason) => void reasons.push(reason));
    await expect(run("all").candidates).rejects.toThrow("statement_timeout");
    expect((await run(["materials"]).candidates).filters.exact?.keys).toEqual(["materials"]);
    const unheld = run(undefined);
    expect(await unheld.candidates).toEqual(query);
    expect(await unheld.counts).toEqual({
      conditions: [{ key: "materials", models: null, isHeld: false }, { key: "priceEur", models: null, isHeld: false }], together: null,
    });
    expect(reasons).toContainEqual(expect.stringContaining("statement_timeout"));
  });

  it("gives no counts for a text not read, and reads no prices for one that names none", async () => {
    const failed = holdToConditions(fakeDb({}).db, query, undefined, Promise.reject(new Error("no reading")), none);
    expect(await failed.counts).toBeNull();
    const { db, reads } = fakeDb({ counts: { models: [125, 182], together: 24 } });
    await holdToConditions(db, query, "all", Promise.resolve(steel), none).counts;
    expect(pricedReads(reads)).toEqual([]);
  });
});

describe("readHiddenCount", () => {
  const known = { 1: { volumeMl: 620 }, 2: { volumeMl: 500 }, 3: { materials: ["stainless-steel" as const] }, 4: {} };

  it("counts, in the results' categories, the models left out only for want of data", async () => {
    const { db, reads } = fakeDb({ categoryIds: [4], unconfirmed: [1, 2, 3, 4], known });
    // 2 holds 500 ml, against 600-650
    expect(await readHiddenCount(db, query, held, [10, 11], [], none)).toBe(3);
    expect(reads.find((sql) => sql.sql.includes("IS NOT TRUE"))?.values).toContainEqual([4]);
  });

  it("reads the prices of those thousands of models only for a price held", () => {
    expect(unconfirmedSql(query, held, [4]).sql).toContain('NULL::float8 AS "priceEur"');
    const priced: ExactFilter = { conditions: { ...NO_CONDITIONS, priceEur: { min: null, max: 10 } }, keys: ["priceEur"], pricedModelIds: [1] };
    expect(unconfirmedSql(query, priced, [4]).sql).toContain("min(pr.amount)::float8");
  });

  it("with no results takes the categories the user filters by, else those the text names, else gives no number", async () => {
    const own = fakeDb({ categoryIds: [4], unconfirmed: [1], known });
    expect(await readHiddenCount(own.db, { ...query, filters: { sharedCategoryIds: [9] } }, held, [], ["drinkware"], none)).toBe(1);
    expect(own.reads.find((sql) => sql.sql.includes("IS NOT TRUE"))?.values).toContainEqual([9]);
    const named = fakeDb({ categoryIds: [4], unconfirmed: [1], known });
    expect(await readHiddenCount(named.db, query, held, [], ["drinkware"], none)).toBe(1);
    expect(await readHiddenCount(fakeDb({ unconfirmed: [1], known }).db, query, held, [], [], none)).toBeNull();
  });

  it("counts no model whose size is known and is not the one asked, whichever side would do", async () => {
    const upTo15: ExactFilter = { conditions: sized([], [15]), keys: ["sizeCm"] };
    const bottles = { 1: { sizesCm: [27, 7] }, 2: {}, 3: { sizesCm: [16] } };
    expect(await readHiddenCount(fakeDb({ categoryIds: [4], unconfirmed: [1, 2, 3], known: bottles }).db, query, upTo15, [10], [], none)).toBe(1);
  });

  it("gives no number past the timeout", async () => {
    expect(await readHiddenCount(fakeDb({ categoryIds: [4], unconfirmed: timedOut() }).db, query, held, [10], [], none)).toBeNull();
  });
});

describe("keepConfirmed", () => {
  const hit = (modelId: number) => ({ modelId, code: `M${modelId}`, isModelCode: true, models: 1 }) as never;

  it("holds the models of a code and of a name to the conditions as those of the lists", async () => {
    const { db } = fakeDb({ passing: [2, 3] });
    const kept = await keepConfirmed(db, { ...query, filters: { exact: held } }, [hit(1), hit(2)], [3, 4]);
    expect(kept).toEqual({ hits: [hit(2)], nameIds: [3] });
  });

  it("leaves them as they are, reading nothing, when no condition is held", async () => {
    const { db, reads } = fakeDb({});
    expect(await keepConfirmed(db, query, [hit(1)], [3])).toEqual({ hits: [hit(1)], nameIds: [3] });
    expect(reads).toEqual([]);
  });
});
