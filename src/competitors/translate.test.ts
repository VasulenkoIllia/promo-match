import { BadRequestError } from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { Budget } from "../embeddings/batch.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import type { CreateMessage } from "../search/query-parse.js";
import type { CatalogSnapshot, ModelInput, VariantInput } from "../suppliers/types.js";
import {
  batchesOfTexts, batchPriceUsd, emptyTranslateCounts, readTranslations, requestOf, type SourceText, Translator,
  translationSpends, translatorFromEnv,
} from "./translate.js";
import { emptyTranslationCounts, textsOf, translateSnapshot, withTranslations } from "./translations.js";

// config.ts reads DATABASE_URL on import; the translations need only its ConfigError
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const text = (sha256: string, value: string, kind: SourceText["kind"] = "name"): SourceText => ({ sha256, text: value, kind });
const answer = (json: unknown, stopReason = "end_turn") => ({
  content: [{ type: "text", text: typeof json === "string" ? json : JSON.stringify(json) }],
  usage: { input_tokens: 1000, output_tokens: 100 }, stop_reason: stopReason,
});

// Answers each call by its texts: the translation is the German upper-cased, or what reply gives
function fakeCreate(reply?: (items: { id: number; de: string }[]) => unknown): { create: CreateMessage; calls: number[] } {
  const calls: number[] = [];
  const create: CreateMessage = (body) => {
    const content = body.messages[0]?.content;
    const { items } = JSON.parse(typeof content === "string" ? content : "{}") as { items: { id: number; de: string }[] };
    calls.push(items.length);
    return Promise.resolve(reply ? reply(items) : answer({ items: items.map((item) => ({ id: item.id, en: item.de.toUpperCase() })) }));
  };
  return { create, calls };
}

const variant = (sku: string, colour: string): VariantInput => ({
  sku, externalId: null, ean: null, color: { de: colour }, colorCode: null, colorGroup: null, size: null, status: null,
  offer: null, printing: null, attributes: {}, prices: [], stock: null,
});
const model = (code: string, fields: Partial<ModelInput>): ModelInput => ({
  code, externalId: null, name: {}, description: {}, category: {}, categoryCode: null, material: {}, brand: null,
  dimensions: null, specFields: { volume: null, texts: [] }, weightGrams: null, countryOfOrigin: null, printing: null,
  printTechniques: [], attributes: {}, photos: [], variants: [], ...fields,
});
const snapshot = (models: ModelInput[]): CatalogSnapshot => ({
  models, techniques: [], raw: [], isComplete: true, fetched: {}, checks: {}, examples: {}, warnings: [],
});

describe("readTranslations", () => {
  const batch = [text("a", "Kugelschreiber"), text("b", "Blau", "colour")];

  it("reads the translations by the texts' hashes, an item left out stays out", () => {
    expect(readTranslations(JSON.stringify({ items: [{ id: 1, en: " blue\n" }] }), batch)).toEqual(new Map([["b", "blue"]]));
  });

  it("leaves out a translation that names a number its German does not, a decimal comma as a point", () => {
    const sized = [text("a", "Becher 1,5 l"), text("b", "Tasse 300 ml")];
    const json = JSON.stringify({ items: [{ id: 0, en: "Cup 1.5 l" }, { id: 1, en: "Mug 500 ml" }] });
    expect(readTranslations(json, sized)).toEqual(new Map([["a", "Cup 1.5 l"]]));
  });

  it.each([
    ["not JSON", "{"],
    ["no list", JSON.stringify({ translations: [] })],
    ["an id out of the batch", JSON.stringify({ items: [{ id: 2, en: "x" }] })],
    ["an id twice", JSON.stringify({ items: [{ id: 0, en: "pen" }, { id: 0, en: "pen" }] })],
    ["an empty translation", JSON.stringify({ items: [{ id: 0, en: " " }] })],
    ["a translation far too long", JSON.stringify({ items: [{ id: 0, en: "x".repeat(201) }] })],
  ])("fails the batch on %s", (_, json) => {
    expect(() => readTranslations(json, batch)).toThrow();
  });
});

describe("requests", () => {
  it("batches texts by count and size, and gives each call room for its answer", () => {
    const texts = Array.from({ length: 120 }, (_, index) => text(String(index), "Tasse"));
    expect(batchesOfTexts(texts).map((batch) => batch.length)).toEqual([50, 50, 20]);
    const long = [text("a", "x".repeat(3_000)), text("b", "x".repeat(3_000))];
    expect(batchesOfTexts(long).map((batch) => batch.length)).toEqual([1, 1]);
    const request = requestOf([text("a", "x".repeat(1_000))]);
    expect(request.max_tokens).toBe(716);
    expect(request.thinking).toEqual({ type: "disabled" });
    expect(request.messages[0]?.content).toBe(JSON.stringify({ items: [{ id: 0, kind: "name", de: "x".repeat(1_000) }] }));
  });
});

describe("Translator", () => {
  const texts = Array.from({ length: 60 }, (_, index) => text(`h${index}`, `Text ${index}`));

  it("translates every batch, at list prices", async () => {
    const { create, calls } = fakeCreate();
    const counts = emptyTranslateCounts();
    const found = await new Translator(create, new Budget(1, "TRANSLATE_BUDGET_USD")).translate(texts, counts, new AbortController().signal);
    expect(calls).toEqual([50, 10]);
    expect(found.get("h3")).toBe("TEXT 3");
    expect(counts).toMatchObject({ calls: 2, translated: 60, failed: 0, spentUsd: 0.0003, inputTokens: 2_000, outputTokens: 200 });
    expect(translationSpends(counts)).toEqual([{
      action: "competitor_translation", provider: "claude", model: "claude-haiku-5-5", inputTokens: 2_000, outputTokens: 200,
      listUsd: 0.0003,
    }]);
  });

  it("leaves a batch answered out of shape German and goes on", async () => {
    const { create } = fakeCreate((items) => (items.length === 10 ? answer("{", "end_turn")
      : answer({ items: items.map((item) => ({ id: item.id, en: item.de })) })));
    const counts = emptyTranslateCounts();
    const found = await new Translator(create, new Budget(1, "TRANSLATE_BUDGET_USD")).translate(texts, counts, new AbortController().signal);
    expect(found.size).toBe(50);
    // Both calls paid once each, as the batch that came back whole (above)
    expect(counts).toMatchObject({ calls: 2, translated: 50, failed: 10, spentUsd: 0.0003 });
    expect(counts.examples[0]).toContain("a batch of 10 texts");
  });

  it("keeps each batch as it comes, so a stop after it loses none that was paid for", async () => {
    const { create } = fakeCreate();
    const kept: number[] = [];
    const keep = (found: ReadonlyMap<string, string>) => {
      kept.push(found.size);
      return Promise.resolve();
    };
    await new Translator(create, new Budget(1, "TRANSLATE_BUDGET_USD"))
      .translate(texts, emptyTranslateCounts(), new AbortController().signal, undefined, keep);
    expect(kept.toSorted((one, other) => one - other)).toEqual([10, 50]);
  });

  it("stops at the budget, keeping what came before", async () => {
    const { create, calls } = fakeCreate();
    const counts = emptyTranslateCounts();
    const found = await new Translator(create, new Budget(0.0001, "TRANSLATE_BUDGET_USD"))
      .translate(texts, counts, new AbortController().signal);
    expect(calls).toEqual([]);
    expect(found.size).toBe(0);
    expect(counts.failed).toBe(60);
    expect(counts.stopped).toContain("TRANSLATE_BUDGET_USD");
  });

  it("says why it stopped when the batches' losses filled the examples", async () => {
    const same = Array.from({ length: 400 }, (_, index) => text(`s${index}`, "Tasse"));
    const { create } = fakeCreate((items) => answer({ items: items.slice(1).map((item) => ({ id: item.id, en: "Mug" })) }));
    const [first] = batchesOfTexts(same);
    const counts = emptyTranslateCounts();
    // Room for 6 of the 8 batches: each answer leaves a text out, so the examples are full before the stop
    await new Translator(create, new Budget(batchPriceUsd(first ?? []) * 6.5, "TRANSLATE_BUDGET_USD"))
      .translate(same, counts, new AbortController().signal);
    expect(counts.examples).toHaveLength(5);
    expect(counts.examples.join(" ")).not.toContain("TRANSLATE_BUDGET_USD");
    expect(counts.stopped).toContain("TRANSLATE_BUDGET_USD");
  });

  it("stops on a request the API rejects, without the key in the report", async () => {
    const create: CreateMessage = () => Promise.reject(new BadRequestError(400, {
      type: "error", error: { type: "invalid_request_error", message: "thinking: not supported sk-secret" },
    }, "bad", new Headers()));
    const counts = emptyTranslateCounts();
    await new Translator(create, new Budget(1, "TRANSLATE_BUDGET_USD"), ["sk-secret"]).translate(texts, counts, new AbortController().signal);
    // Both batches had started when the first was rejected; no other starts
    expect(counts.calls).toBe(2);
    expect(counts.failed).toBe(60);
    expect(counts.stopped).toContain("HTTP 400");
    expect(counts.stopped).not.toContain("sk-secret");
  });
});

describe("translatorFromEnv", () => {
  it("builds no client without a budget, so a key that does not parse stops no import", () => {
    const fromEnv = vi.fn();
    vi.stubEnv("TRANSLATE_BUDGET_USD", "");
    expect(translatorFromEnv([], fromEnv)).toEqual({ translator: undefined, offReason: "TRANSLATE_BUDGET_USD is not set" });
    expect(fromEnv).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

describe("textsOf and withTranslations", () => {
  const catalog = snapshot([
    model("1", { name: { de: "Tasse" }, description: { de: "Keramik" }, variants: [variant("1-1", "Blau"), variant("1-2", "Blau")] }),
    model("2", { name: { de: "Tasse" }, material: { de: "Keramik" } }),
    model("3", { name: { de: "Mug", en: "Mug" } }),
  ]);

  it("takes each German text once, and none that has its English", () => {
    expect(textsOf(catalog).map((each) => [each.text, each.kind])).toEqual([["Tasse", "name"], ["Keramik", "description"], ["Blau", "colour"]]);
  });

  it("puts the English beside the German it is known for", () => {
    const hashes = new Map(textsOf(catalog).map((each) => [each.text, each.sha256]));
    const translated = withTranslations(catalog, new Map([[hashes.get("Tasse") ?? "", "Mug"], [hashes.get("Blau") ?? "", "blue"]]));
    expect(translated.models[0]?.name).toEqual({ de: "Tasse", en: "Mug" });
    expect(translated.models[0]?.description).toEqual({ de: "Keramik" });
    expect(translated.models[0]?.variants.map((each) => each.color)).toEqual([{ de: "Blau", en: "blue" }, { de: "Blau", en: "blue" }]);
    expect(translated.models[2]?.name).toEqual({ de: "Mug", en: "Mug" });
  });
});

describe("translateSnapshot", () => {
  it("leaves what a stopped translation paid in the run's counts", async () => {
    const controller = new AbortController();
    // The run is stopped (SIGTERM) as the first batch is kept
    const db = {
      $queryRaw: () => Promise.resolve([]),
      $executeRaw: () => {
        controller.abort(new Error("SIGTERM"));
        return Promise.resolve(0);
      },
    } as unknown as PrismaClient;
    const catalog = snapshot(Array.from({ length: 60 }, (_, index) => model(`${index}`, { name: { de: `Text ${index}` } })));
    const counts = emptyTranslationCounts();
    // The first batch answered and paid; the second still waits for its answer when the run is stopped
    const { create: answer } = fakeCreate();
    let calls = 0;
    const create: CreateMessage = (body, signal) => {
      calls += 1;
      if (calls === 1) return answer(body, signal);
      return new Promise((_, reject) => controller.signal.addEventListener("abort", () => reject(new Error("aborted"))));
    };
    const translator = new Translator(create, new Budget(1, "TRANSLATE_BUDGET_USD"));
    await expect(translateSnapshot(db, "competitor-a", catalog,
      { translator, offReason: "", isDryRun: false, log: vi.fn(), signal: controller.signal }, counts)).rejects.toThrow("SIGTERM");
    expect(counts).toMatchObject({ texts: 60, left: 60 });
    expect(counts.spentUsd).toBeGreaterThan(0);
    expect(translationSpends(counts)).toMatchObject([{ action: "competitor_translation", listUsd: counts.spentUsd }]);
  });
});
