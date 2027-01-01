// Each search setting on the search itself (src/search/settings.ts, search.ts): what it reads, pays for and ranks
import { describe, expect, it, vi } from "vitest";
import type { EmbeddingProvider } from "../embeddings/provider.js";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import { NO_CONDITIONS } from "./conditions.js";
import { SearchInputError } from "./errors.js";
import type { QueryParse, QueryParser } from "./query-parse.js";
import type { Conditions } from "./query-parse-contract.js";
import { FeatureChecker } from "./feature-check.js";
import { hasQueryText, searchInput, type SearchInput } from "./request.js";
import { createSearchService, DailyBudget, QueryEmbedder } from "./search.js";
import { CODE_DEFAULT_SETTINGS, type SearchSettings, settingsInput } from "./settings.js";

// config.ts reads DATABASE_URL on import; the search itself does not need it here
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const IMAGE_VECTOR = "[1,0]";
// The vector of another photo of the product: any bytes but "x"
const SECOND_IMAGE_VECTOR = "[1,1]";

// The image's vector and the text's differ, so a list knows which input it compares
function fakeProvider(): EmbeddingProvider & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls, code: "gemini", name: "gemini-embedding-2/1536", dimensions: 2, maxImagesPerRequest: 1, maxTextsPerRequest: 1, maxImageBytesPerRequest: 1,
    maxImagePixels: 1, priceUsd: () => 0,
    embedImages: (images) => {
      calls.push("image");
      return Promise.resolve({ vectors: [images[0]?.bytes.toString() === "x" ? [1, 0] : [1, 1]], usage: {} });
    },
    embedTexts: (texts) => {
      calls.push(`text ${texts[0]?.text}`);
      return Promise.resolve({ vectors: [[0, 1]], usage: {} });
    },
  };
}

interface Catalogue {
  // Each list's models, best first; secondPhoto: the photo-to-photo list of another photo of the product
  lists: { imagePhoto?: number[]; imageText?: number[]; textPhoto?: number[]; textText?: number[]; secondPhoto?: number[] };
  colors?: Record<number, string[]>;
  materials?: Record<number, string[]>;
  volumes?: Record<number, number>;
  inCategory?: number[];
  // The models any shared category maps; inCategory when left out
  mapped?: number[];
  // The suppliers' models by name, for the name match (src/search/name-match.ts); every one passes the filters. "failing":
  // the read of the names fails
  names?: Record<number, string> | "failing";
}

// The models a list is held to (src/search/store.ts, filters.modelIds): the one array of numbers among the values
function heldTo(sql: string, values: unknown[]): number[] | undefined {
  if (!sql.includes("m.id = ANY(")) return undefined;
  return values.find((value): value is number[] => Array.isArray(value) && value.every((each) => typeof each === "number"));
}

// A database whose nearest queries find the catalogue's lists, and which knows its models' colours, materials and the
// category drinkware.mugs (id 4)
function fakeDb({ lists, colors = {}, materials = {}, volumes = {}, inCategory = [], mapped = inCategory, names = {} }: Catalogue): PrismaClient {
  const ids = [...new Set(Object.values(lists).flat())];
  const nearest = (sql: string, values: unknown[]) => {
    const isPhoto = sql.includes("FROM photo_embedding");
    const isSecond = values.includes(SECOND_IMAGE_VECTOR);
    const isImage = isSecond || values.includes(IMAGE_VECTOR);
    const photoList = isSecond ? lists.secondPhoto : lists.imagePhoto;
    const all = (isPhoto ? (isImage ? photoList : lists.textPhoto) : (isImage ? lists.imageText : lists.textText)) ?? [];
    const held = heldTo(sql, values);
    const found = held ? all.filter((modelId) => held.includes(modelId)) : all;
    return found.map((modelId, index) => (isPhoto
      ? { modelId, photoId: modelId * 10, imageSha256: `p${modelId}`, distance: 0.1 + index / 100 }
      : { modelId, distance: 0.1 + index / 100 }));
  };
  const answer = (sql: string, values: unknown[]): unknown[] => {
    if (sql.includes("AS candidates")) return [{ candidates: 0 }];
    if (sql.includes("AS distance")) return nearest(sql, values);
    if (sql.includes("\"sourceName\"")) {
      return ids.map((id) => ({ id, sourceCode: "axpol", sourceName: "Axpol", code: `M${id}`, name: `Mug ${id}`, category: [], coverPhotoUrl: null }));
    }
    if (sql.includes("array_agg(DISTINCT v.color")) return Object.entries(colors).map(([modelId, names]) => ({ modelId: Number(modelId), colors: names }));
    if (sql.includes("volume_ml AS")) {
      return ids.map((id) => ({
        id, volumeMl: volumes[id] ?? null, materials: materials[id] ?? [], sizesCm: [], printTechniques: [], sheets: null, gsm: null,
      }));
    }
    if (sql.includes("FROM category g")) return [{ code: "drinkware.mugs", categoryId: 4 }];
    if (sql.includes("source_category sc")) return (sql.includes("category_id = ANY") ? inCategory : mapped).map((id) => ({ id }));
    if (sql.includes("AS description")) {
      return ids.map((modelId) => ({ modelId, name: `Mug ${modelId}`, description: null, materials: [], volumeMl: null, colors: [] }));
    }
    if (sql.includes('AS "names"')) {
      if (names === "failing") throw new Error("connection lost");
      return Object.entries(names).map(([modelId, name]) => ({ modelId: Number(modelId), names: [name], descriptions: [] }));
    }
    if (sql.includes("SELECT m.id FROM product_model m JOIN source s")) return (heldTo(sql, values) ?? []).map((id) => ({ id }));
    return [];
  };
  return {
    // A tagged template is put together as Prisma does it, the fragments inside it included
    $queryRaw: (query: readonly string[] | Prisma.Sql, ...values: unknown[]) => {
      const sql = query instanceof Prisma.Sql ? query : new Prisma.Sql(query, values);
      return Promise.resolve(answer(sql.sql, sql.values));
    },
    $transaction: (queries: Promise<unknown>[]) => Promise.all(queries),
  } as unknown as PrismaClient;
}

const image = { bytes: Buffer.from("x"), info: { mimeType: "image/jpeg" as const, width: 10, height: 10 } };

function reading(products: string[], suggested: { colors?: string[]; sharedCategories?: string[] } = {},
  conditions: Conditions = NO_CONDITIONS): QueryParse {
  return {
    status: "ok", model: "claude-haiku-5-5", englishText: products.join("; "), products, conditions: products.map(() => conditions),
    suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null, ...suggested } as never, dropped: [], usage: null,
  };
}

function run(catalogue: Catalogue, input: Pick<SearchInput, "text" | "image" | "moreImages">, settings: Partial<SearchSettings> = {},
  parse: QueryParse = reading(["red mug"]), checker?: FeatureChecker) {
  const provider = fakeProvider();
  const texts: string[] = [];
  const withPhoto: boolean[] = [];
  const parser: Pick<QueryParser, "parse"> = {
    parse: (text, _signal, options) => {
      texts.push(text);
      withPhoto.push(Boolean(options?.isWithPhoto));
      return Promise.resolve(parse);
    },
  };
  const service = createSearchService(fakeDb(catalogue), new QueryEmbedder(new DailyBudget(1), () => provider), parser, {}, checker);
  const searched = searchInput({
    ...input, filters: {}, ...settingsInput({ ...CODE_DEFAULT_SETTINGS, ...settings }, hasQueryText(input.text)),
  });
  return { provider, texts, withPhoto, response: service.search(searched, AbortSignal.timeout(1000)) };
}

const idsOf = async ({ response }: ReturnType<typeof run>) => (await response).results.map((result) => result.modelId);

// The photo list against the three others
const disagreeing: Catalogue = { lists: { imagePhoto: [1, 2, 3, 4], imageText: [4, 3, 2, 1], textPhoto: [4, 3, 2, 1], textText: [4, 3, 2, 1] } };
const both = { text: "червона чашка", image };

describe("the code's defaults", () => {
  it("rank as the search did before the switches", async () => {
    const before = createSearchService(fakeDb(disagreeing), new QueryEmbedder(new DailyBudget(1), fakeProvider), {
      parse: () => Promise.resolve(reading(["red mug"])),
    });
    const old = await before.search(searchInput({ ...both, filters: {} }), AbortSignal.timeout(1000));
    const now = await run(disagreeing, both).response;
    expect(now.results.map(({ modelId, score, lists }) => ({ modelId, score, lists })))
      .toEqual(old.results.map(({ modelId, score, lists }) => ({ modelId, score, lists })));
    expect(now.results.map((result) => result.modelId)).toEqual([4, 3, 2, 1]);
  });
});

describe("«Порядок, коли є фото»", () => {
  it("lets the photo-to-photo list order the results when it weighs more or decides", async () => {
    expect(await idsOf(run(disagreeing, both))).toEqual([4, 3, 2, 1]);
    expect(await idsOf(run(disagreeing, both, { photoOrder: "photo-heavier" }))).toEqual([1, 2, 3, 4]);
    expect(await idsOf(run(disagreeing, both, { photoOrder: "photo-decides" }))).toEqual([1, 2, 3, 4]);
  });

  it("puts what the photo did not find after what it found when it decides", async () => {
    const catalogue = { lists: { imagePhoto: [1, 2], imageText: [3], textPhoto: [3], textText: [3] } };
    expect(await idsOf(run(catalogue, both))).toEqual([3, 1, 2]);
    expect(await idsOf(run(catalogue, both, { photoOrder: "photo-decides" }))).toEqual([1, 2, 3]);
  });

  it("decides by the photo alone on «Авто», and only weighs it more beside a text", async () => {
    // Model 2 a place below model 1 in the photo list and first in every other: ×5 lets it pass, the photo deciding does not
    const catalogue = { lists: { imagePhoto: [1, 2], imageText: [2], textPhoto: [2], textText: [2] } };
    expect(await idsOf(run(catalogue, { image }, { photoOrder: "photo-heavier" }))).toEqual([2, 1]);
    expect(await idsOf(run(catalogue, { image }, { photoOrder: "auto" }))).toEqual([1, 2]);
    expect(await idsOf(run(catalogue, both, { photoOrder: "auto" }))).toEqual([2, 1]);
    expect(await idsOf(run(catalogue, both, { photoOrder: "photo-decides" }))).toEqual([1, 2]);
  });
});

describe("the lists", () => {
  it("reads no list turned off: the photo against the model texts", async () => {
    const search = run(disagreeing, both, { hasImageTextList: false });
    expect((await search.response).lists).toEqual(["image-photo", "text-photo", "text-text"]);
  });

  it("reads one text list without the other", async () => {
    expect((await run(disagreeing, both, { hasTextPhotoList: false }).response).lists).toEqual(["image-photo", "image-text", "text-text"]);
    expect((await run(disagreeing, both, { hasTextTextList: false }).response).lists).toEqual(["image-photo", "image-text", "text-photo"]);
  });

  it("neither reads nor pays for the text when both text lists are off", async () => {
    const search = run(disagreeing, both, { hasTextPhotoList: false, hasTextTextList: false });
    expect((await search.response).lists).toEqual(["image-photo", "image-text"]);
    expect(search.provider.calls).toEqual(["image"]);
    expect(search.texts).toEqual([]);
  });

  it("refuses a query whose every list is off before anything is paid for", async () => {
    const search = run(disagreeing, { text: "червона чашка" }, { hasTextPhotoList: false, hasTextTextList: false });
    await expect(search.response).rejects.toThrow(SearchInputError);
    await expect(search.response).rejects.toThrow("the search settings turn off every list of this query: text-photo, text-text");
    expect(search.provider.calls).toEqual([]);
    expect(search.texts).toEqual([]);
  });
});

describe("«Спершу товари з назвою із запиту»", () => {
  const named: Catalogue = { lists: { textText: [2, 3, 1], textPhoto: [3, 2, 1] }, names: { 1: "Bavary mug", 2: "Thermo mug", 3: "Lumbar mug" } };

  it("puts the model the text names first by default, and leaves the lists' order when off", async () => {
    expect(await idsOf(run(named, { text: "кружка Bavary" }))).toEqual([1, 2, 3]);
    expect(await idsOf(run(named, { text: "кружка Bavary" }, { isNameMatch: false }))).toEqual([2, 3, 1]);
  });

  it("moves nothing for a text that names no model, a photo alone or a text beside a photo", async () => {
    expect(await idsOf(run(named, { text: "кружка" }))).toEqual([2, 3, 1]);
    expect(await idsOf(run({ ...named, lists: { imagePhoto: [2, 1] } }, { image }))).toEqual([2, 1]);
    const beside = { ...named, lists: { ...named.lists, imagePhoto: [2, 3], imageText: [2, 3] } };
    expect((await idsOf(run(beside, { text: "кружка Bavary", image })))[0]).not.toBe(1);
  });

  it("keeps the lists of a model named from past the limit", async () => {
    const many = Array.from({ length: 30 }, (_, index) => index + 1);
    const { response } = run({ lists: { textText: many, textPhoto: many }, names: { 30: "Bavary mug", 1: "Thermo mug" } }, { text: "Bavary" });
    const [first] = (await response).results;
    expect(first?.modelId).toBe(30);
    expect(first?.lists["text-text"]?.rank).toBe(30);
    expect((await response).results).toHaveLength(24);
  });

  it("goes on in the lists' order when the read of the names fails, and says why", async () => {
    const { response } = run({ ...named, names: "failing" }, { text: "кружка Bavary" });
    expect((await response).results.map((result) => result.modelId)).toEqual([2, 3, 1]);
    expect((await response).nameMatchFailure).toBe("connection lost");
  });
});

describe("«Читати запит через AI»", () => {
  it("embeds the text as it is without Claude", async () => {
    const search = run(disagreeing, { text: "червона чашка" }, { isParseQuery: false });
    expect((await search.response).queryParse).toBeNull();
    expect(search.texts).toEqual([]);
    expect(search.provider.calls).toEqual(["text червона чашка"]);
  });
});

// Model 2 a little above model 1 by the text alone
const close: Catalogue = { lists: { textPhoto: [2, 1], textText: [2, 1] } };
const text = { text: "червона чашка" };
const scoreOf = async (search: ReturnType<typeof run>, modelId: number) =>
  (await search.response).results.find((result) => result.modelId === modelId)?.score ?? 0;

describe("«Піднімати названий колір»", () => {
  const red = { ...close, colors: { 1: ["Red"], 2: ["Black"] } };
  const parse = reading(["mug"], { colors: ["red"] });

  it("lifts the model of the colour asked by its level, and not at all when off", async () => {
    expect(await idsOf(run(red, text, { colorLift: "off" }, parse))).toEqual([2, 1]);
    expect(await idsOf(run(red, text, {}, parse))).toEqual([1, 2]);
    const off = await scoreOf(run(red, text, { colorLift: "off" }, parse), 1);
    expect(await scoreOf(run(red, text, {}, parse), 1)).toBeCloseTo(off * 1.1, 5);
    expect(await scoreOf(run(red, text, { colorLift: "strong" }, parse), 1)).toBeCloseTo(off * 1.5, 5);
  });
});

describe("«Піднімати названу категорію»", () => {
  it("lifts the models of the category a reader suggests by its level", async () => {
    const mugs = { ...close, inCategory: [1] };
    const parse = reading(["mug with a logo"], { sharedCategories: ["drinkware.mugs"] });
    expect(await idsOf(run(mugs, text, { categoryLift: "off" }, parse))).toEqual([2, 1]);
    expect(await idsOf(run(mugs, text, {}, parse))).toEqual([1, 2]);
    const off = await scoreOf(run(mugs, text, { categoryLift: "off" }, parse), 1);
    expect(await scoreOf(run(mugs, text, { categoryLift: "strong" }, parse), 1)).toBeCloseTo(off * 1.5, 5);
  });

  it("drops the lists of a text beside a photo that only names the category and lifts it, or treats it as any text when off", async () => {
    const mugs = { lists: { imagePhoto: [2, 1], imageText: [2, 1], textPhoto: [1], textText: [1] }, inCategory: [1] };
    const parse = reading(["mug"], { sharedCategories: ["drinkware.mugs"] });
    const weak = run(mugs, both, {}, parse);
    expect((await weak.response).lists).toEqual(["image-photo", "image-text"]);
    const off = await run(mugs, both, { categoryLift: "off" }, parse).response;
    expect(off.lists).toEqual(["image-photo", "image-text", "text-photo", "text-text"]);
    const plain = 1 / 62 + 1 / 62;
    expect(await scoreOf(weak, 1)).toBeCloseTo(plain * 3, 5);
    expect(await scoreOf(run(mugs, both, { categoryLift: "strong" }, parse), 1)).toBeCloseTo(plain * 5, 5);
  });
});

describe("«Опускати те, що запит виключає»", () => {
  it("sinks a model of the colour ruled out, and keeps its place when off", async () => {
    const black = { ...close, colors: { 1: ["Red"], 2: ["Black"] } };
    const parse = reading(["mug"], {}, { ...NO_CONDITIONS, excludedColors: ["black"] });
    expect(await idsOf(run(black, text, {}, parse))).toEqual([1, 2]);
    expect(await idsOf(run(black, text, { isExclusionSink: false }, parse))).toEqual([2, 1]);
  });
});

describe("several photos of one product", () => {
  const side = { bytes: Buffer.from("y"), info: image.info };
  const catalogue: Catalogue = { lists: { imagePhoto: [1, 2, 3], secondPhoto: [2, 3, 4] } };

  it("combines each photo's list into one, a model first for a photo above one near both, and the nearest to both first", async () => {
    const search = run(catalogue, { image, moreImages: [side] });
    const response = await search.response;
    expect(response.results.map((result) => result.modelId)).toEqual([2, 1, 3, 4]);
    expect(response.lists).toEqual(["image-photo", "image-text"]);
    expect(search.provider.calls).toEqual(["image", "image"]);
  });

  it("searches by one photo as before", async () => {
    expect(await idsOf(run(catalogue, { image }))).toEqual([1, 2, 3]);
  });
});

describe("«Текст поруч із фото»", () => {
  // The photo finds 1 and 2; the text alone 3 first, then 2 over 1
  const catalogue: Catalogue = { lists: { imagePhoto: [1, 2], imageText: [2, 1], textPhoto: [3, 2, 1], textText: [3, 2, 1] } };

  it("reads the text as a query of its own by default, which brings a model the photo did not find", async () => {
    const search = run(catalogue, both);
    expect(await idsOf(search)).toEqual([2, 1, 3]);
    expect(search.withPhoto).toEqual([false]);
  });

  it("orders only what the photo found when the text refines it, read as the details of the photo's product", async () => {
    const search = run(catalogue, both, { photoText: "refine" });
    expect(await idsOf(search)).toEqual([2, 1]);
    expect(search.withPhoto).toEqual([true]);
  });

  it("takes the photo's product alone, and a text of no product as it is, over the photo's models too", async () => {
    const two = run(catalogue, both, { photoText: "refine" }, reading(["mug", "pen"]));
    await two.response;
    expect(two.provider.calls.sort()).toEqual(["image", "text mug"]);
    const none = run(catalogue, both, { photoText: "refine" }, reading([]));
    expect(await idsOf(none)).toEqual([2, 1]);
    expect(none.provider.calls.sort()).toEqual(["image", "text червона чашка"]);
  });

  it("holds the pass over the models that fit to what the photo found", async () => {
    const sized = { ...catalogue, volumes: { 1: 500, 2: 100, 3: 500 } };
    const parse = reading(["mug"], {}, { ...NO_CONDITIONS, volumeMl: { min: 400, max: null } });
    const refined = await run(sized, both, { photoText: "refine", isConditionPass: true }, parse).response;
    expect(refined.results.map((result) => result.modelId)).toEqual([1, 2]);
    expect(refined.results[0]?.conditionMatch?.volumeMl).toBe("fits");
    expect(await idsOf(run(sized, both, { isConditionPass: true }, parse))).toContain(3);
  });

  it("reads a text that only names the category beside the photo by the category alone, over the photo's models", async () => {
    const mugs = { ...catalogue, inCategory: [1] };
    const search = run(mugs, both, { photoText: "refine" }, reading(["mug"], { sharedCategories: ["drinkware.mugs"] }));
    const response = await search.response;
    expect(response.lists).toEqual(["image-photo", "image-text"]);
    expect(response.results.map((result) => result.modelId)).toEqual([1, 2]);
    expect(search.provider.calls).toEqual(["image"]);
  });

  it("reads a text without a photo as before", async () => {
    const search = run(catalogue, text, { photoText: "refine" });
    expect(await idsOf(search)).toEqual([3, 2, 1]);
    expect(search.withPhoto).toEqual([false]);
  });
});

describe("«Опускати інші типи товару»", () => {
  // By the text 1 a little above 3 and 3 above 2; 1 is of another category, 2 a mug, 3 of no category
  const catalogue: Catalogue = { lists: { textPhoto: [1, 3, 2], textText: [1, 3, 2] }, inCategory: [2], mapped: [1, 2] };
  const parse = reading(["mug with a carabiner handle"], { sharedCategories: ["drinkware.mugs"] });

  it("sinks a model of another category, keeps one no category maps, and moves nothing when off", async () => {
    expect(await idsOf(run(catalogue, text, { categoryLift: "off" }, parse))).toEqual([1, 3, 2]);
    expect(await idsOf(run(catalogue, text, { categoryLift: "off", isOtherTypeSink: true }, parse))).toEqual([3, 2, 1]);
  });

  it("sinks nothing when the reading names no category", async () => {
    expect(await idsOf(run(catalogue, text, { isOtherTypeSink: true }, reading(["mug"])))).toEqual([1, 3, 2]);
  });
});

describe("«Перевіряти ознаки через Claude»", () => {
  const catalogue: Catalogue = { lists: { textPhoto: [1, 2, 3], textText: [1, 2, 3] } };
  const answer = (json: unknown) => ({
    content: [{ type: "text", text: JSON.stringify(json) }], usage: { input_tokens: 900, output_tokens: 40 }, stop_reason: "end_turn",
  });
  const checkerOf = (reply: () => unknown) => new FeatureChecker("claude-haiku-5-5", new DailyBudget(1), () => Promise.resolve(reply()));

  it("puts the models with every feature first and those against last, and says what it found", async () => {
    const response = await run(catalogue, text, { isFeatureCheck: true }, reading(["mug"]),
      checkerOf(() => answer({ fits: [3], against: [1] }))).response;
    expect(response.results.map((result) => result.modelId)).toEqual([3, 2, 1]);
    expect(response.featureChecks).toEqual([{
      status: "ok", model: "claude-haiku-5-5", checked: 3, fits: 1, against: 1, usage: { inputTokens: 900, outputTokens: 40 },
    }]);
    const check = response.spends.find((spend) => spend.action === "search_feature_check");
    expect(check).toMatchObject({ provider: "claude", model: "claude-haiku-5-5", inputTokens: 900, outputTokens: 40 });
    expect(check?.listUsd).toBeCloseTo((900 * 0.1 + 40 * 0.5) / 1_000_000, 12);
  });

  it("keeps the order and says why when the answer is out of shape", async () => {
    const response = await run(catalogue, text, { isFeatureCheck: true }, reading(["mug"]),
      checkerOf(() => answer({ fits: [9], against: [] }))).response;
    expect(response.results.map((result) => result.modelId)).toEqual([1, 2, 3]);
    expect(response.featureChecks).toMatchObject([{ status: "unavailable", reason: "bad-answer" }]);
  });

  it("asks nothing when off, or for a photo alone", async () => {
    let asked = 0;
    const checker = checkerOf(() => {
      asked += 1;
      return answer({ fits: [], against: [] });
    });
    expect((await run(catalogue, text, {}, reading(["mug"]), checker).response).featureChecks).toEqual([]);
    expect((await run({ lists: { imagePhoto: [1] } }, { image }, { isFeatureCheck: true }, reading(["mug"]), checker).response)
      .featureChecks).toEqual([]);
    expect(asked).toBe(0);
  });

  it("tells Claude what the query rules out while the exclusion sinks, so a model ruled out does not go first", async () => {
    const sent: unknown[] = [];
    const checker = new FeatureChecker("claude-haiku-5-5", new DailyBudget(1), (body) => {
      sent.push(body.messages[0]?.content);
      return Promise.resolve(answer({ fits: [], against: [] }));
    });
    const ruledOut: Conditions = { ...NO_CONDITIONS, excludedMaterials: ["plastic"] };
    await run(catalogue, text, { isFeatureCheck: true }, reading(["mug"], {}, ruledOut), checker).response;
    await run(catalogue, text, { isFeatureCheck: true, isExclusionSink: false }, reading(["mug"], {}, ruledOut), checker).response;
    expect(sent[0]).toContain("Product asked: mug\nNot wanted: materials plastic\n");
    expect(sent[1]).not.toContain("Not wanted");
  });
});
