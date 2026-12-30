import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CALL_GAP_MS, CollectionRefused, CollectionsClient, CollectionUnavailable, collectionOf, errorCodeOf, onDemandSources, type PriceOrderRequest,
  snapshotOf,
} from "./collections-api.js";
import { collectionAnswer, doneAnswer, errorAnswer, snapshotAnswer, SOURCE } from "./price-fixture.js";
import { GridTooLarge } from "./price-grid.js";
import { ScraperError } from "./scraper-api.js";

const API_KEY = "scraper-api-key-of-promo-match";
const ORDER: PriceOrderRequest = {
  idempotencyKey: "00000000-0000-4000-8000-000000000001", modelId: 7, source: SOURCE, externalId: "1000001", quantities: [300],
  isSiteQuantities: false, printOptions: ["1 Farbe"], maxAgeSeconds: 21_600,
};
let calls: { url: string; init: RequestInit }[] = [];

function serve(answer: () => Response | Error): void {
  vi.stubGlobal("fetch", (input: URL, init: RequestInit) => {
    calls.push({ url: input.href, init });
    const given = answer();
    return given instanceof Error ? Promise.reject(given) : Promise.resolve(given);
  });
}

const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });
const client = () => new CollectionsClient("https://scraper.example", API_KEY);

afterEach(() => {
  vi.unstubAllGlobals();
  calls = [];
});

describe("an order", () => {
  it("goes out once with its key, held to the quantity and the printing asked for", async () => {
    serve(json(collectionAnswer(), 202));
    expect((await client().order(ORDER)).id).toBe(41);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://scraper.example/v1/collections");
    expect(calls[0]?.init).toMatchObject({ method: "POST", headers: { "Idempotency-Key": ORDER.idempotencyKey, "X-API-Key": API_KEY } });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      kind: "price_grid", price_grid: { quantities: [300], site_quantities: false },
      targets: [{ source: SOURCE, external_id: "1000001", price_grid: { axes: { print_option: ["1 Farbe"] } } }],
      max_age_seconds: 21_600, client_ref: "model-7",
    });
  });

  it("names no printing when every kind is wanted", async () => {
    serve(json(collectionAnswer()));
    await client().order({ ...ORDER, printOptions: [] });
    expect((JSON.parse(calls[0]?.init.body as string) as { targets: unknown[] }).targets).toEqual([{ source: SOURCE, external_id: "1000001" }]);
  });

  it("tells a refusal from a service worth asking again, one call each", async () => {
    const refusals: [unknown, number, string][] = [
      [errorAnswer("unauthorized"), 401, "unauthorized"], [errorAnswer("idempotency_key_reused"), 409, "idempotency_key_reused"],
      [errorAnswer("invalid_request", "item_not_found"), 422, "item_not_found"],
      [errorAnswer("too_many_active_targets"), 429, "too_many_active_targets"],
      [errorAnswer("stored_data_invalid"), 500, "stored_data_invalid"], [errorAnswer("collection_not_found"), 404, "collection_not_found"],
    ];
    for (const [body, status, code] of refusals) {
      serve(json(body, status));
      const error: unknown = await client().order(ORDER).catch((thrown: unknown) => thrown);
      expect(error, code).toBeInstanceOf(CollectionRefused);
      expect((error as CollectionRefused).code).toBe(code);
    }
    const passing = [
      json(errorAnswer("database_unavailable"), 503), json(errorAnswer("internal_error"), 500), json("Too Many Requests", 429),
      // Of what stands before the service, while its container is replaced or under a challenge
      json("404 page not found", 404), json("<html>", 403), json("<html>", 502),
      () => new TypeError("fetch failed", { cause: new Error("ECONNRESET") }),
    ];
    for (const answer of passing) {
      serve(answer);
      await expect(client().order(ORDER)).rejects.toBeInstanceOf(CollectionUnavailable);
    }
    expect(calls).toHaveLength(refusals.length + passing.length);
  });

  it("ends a call under way when the app closes, as one worth asking again", async () => {
    const closing = new AbortController();
    vi.stubGlobal("fetch", (_url: URL, { signal }: RequestInit) => new Promise((_resolve, reject) => {
      signal?.addEventListener("abort", () => reject(signal.reason as Error));
    }));
    const answer = new CollectionsClient("https://scraper.example", API_KEY, closing.signal).collection(41);
    closing.abort();
    await expect(answer).rejects.toBeInstanceOf(CollectionUnavailable);
  });

  it("starts its calls apart from each other, however many are asked for at once, and none once the app closes", async () => {
    const startsMs: number[] = [];
    vi.stubGlobal("fetch", () => {
      startsMs.push(performance.now());
      return Promise.resolve(json(collectionAnswer())());
    });
    const closing = new AbortController();
    const one = new CollectionsClient("https://scraper.example", API_KEY, closing.signal);
    const askedMs = performance.now();
    const answers = Array.from({ length: 8 }, (_answer, index) => one.collection(index + 1));
    const ends = Promise.allSettled(answers);
    await Promise.all(answers.slice(0, 3));
    closing.abort();
    // Each at its turn or later, on a busy machine too; a timer of Node may fire a millisecond early
    for (const [turn, startMs] of startsMs.entries()) expect(startMs - askedMs).toBeGreaterThan(turn * CALL_GAP_MS - 5);
    const last = (await ends).at(-1);
    expect(last?.status === "rejected" && last.reason).toBeInstanceOf(CollectionUnavailable);
    expect(startsMs.length).toBeLessThan(answers.length);
  });

  it("does not call a snapshot over the cap a service worth asking again", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(new Uint8Array(33 * 1_048_576))));
    await expect(client().snapshot(9)).rejects.toBeInstanceOf(GridTooLarge);
  });

  it("keeps the key out of its errors", async () => {
    serve(json({ error: { code: "invalid_request", message: API_KEY } }, 422));
    const error: unknown = await client().order(ORDER).catch((thrown: unknown) => thrown);
    expect((error as Error).message).toContain("422");
    expect((error as Error).message).not.toContain(API_KEY);
  });
});

describe("the paths", () => {
  it("reads an order, a snapshot and the sources, and nothing else", async () => {
    serve(json(collectionAnswer()));
    await client().collection(41);
    serve(json(snapshotAnswer()));
    await client().snapshot(9);
    serve(json({ sources: [{ name: SOURCE, is_enabled: true, on_demand: ["price_grid"] }] }));
    expect(await client().onDemandSources()).toEqual(new Set([SOURCE]));
    expect(calls.map((call) => call.url.replace("https://scraper.example", ""))).toEqual(["/v1/collections/41", "/v1/snapshots/9", "/v1/sources"]);
    calls = [];
    for (const id of [0, -1, 1.5, Number.NaN]) await expect(client().collection(id)).rejects.toThrow("is not a path");
    expect(calls).toHaveLength(0);
  });
});

describe("the answers", () => {
  it("reads the progress, the estimate and why it waits", () => {
    expect(collectionOf(collectionAnswer())).toEqual({
      id: 41, finishedAt: null, isCollecting: true, progress: { done: 48, expected: 120, isExpectedFinal: false },
      estimatedFinishAt: "2026-12-23T10:09:10.000Z", waiting: null, snapshotId: null, errorCode: null, errorMessage: null,
    });
    expect(collectionOf(collectionAnswer({ error: { code: "run_failed", message: "no worker" } })))
      .toMatchObject({ errorCode: "run_failed", errorMessage: "no worker" });
    expect(collectionOf(collectionAnswer({ state: "queued", waiting: { reason: "cooldown", resume_after: "2026-12-23T10:30:00Z" } })))
      .toMatchObject({ isCollecting: false, waiting: { reason: "cooldown", resumeAfter: "2026-12-23T10:30:00.000Z" } });
  });

  it("counts an order of a state it does not know as going on until it has finished_at", () => {
    expect(collectionOf(collectionAnswer({ state: "polishing" }, { state: "polishing" })).finishedAt).toBeNull();
    expect(collectionOf(doneAnswer())).toMatchObject({ finishedAt: "2026-12-23T10:02:01.000Z", snapshotId: 9 });
  });

  it("stops on an answer of another shape", () => {
    for (const value of [null, {}, { id: 41, targets: [] }, collectionAnswer({ progress: null }), collectionAnswer({}, { finished_at: "soon" })]) {
      expect(() => collectionOf(value)).toThrow(ScraperError);
    }
    for (const overrides of [{ kind: "photos" }, { collected_at: null }, { is_complete: 1 }, { price_grid: null }, { source: null }]) {
      expect(() => snapshotOf(snapshotAnswer(overrides))).toThrow(ScraperError);
    }
  });

  it("offers a collection only from a source enabled and able to", () => {
    const source = (name: string, fields: object = {}) => ({ name, is_enabled: true, on_demand: ["price_grid"], ...fields });
    const sources = [
      source(SOURCE), source("source-b", { is_enabled: false }), source("source-c", { on_demand: [] }),
      source("source-d", { on_demand: undefined }), source("source-e", { on_demand: ["photos", "price_grid"] }), null,
    ];
    expect(onDemandSources({ sources })).toEqual(new Set([SOURCE, "source-e"]));
    expect(() => onDemandSources({ sources: null })).toThrow(ScraperError);
  });

  it("reads no code from a body that is not the service's", () => {
    for (const body of ["Too Many Requests", "null", "{}", "[]"]) expect(errorCodeOf(body)).toBeNull();
  });
});
