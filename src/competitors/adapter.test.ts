import { describe, expect, it, vi } from "vitest";
import type { NormalizedCatalog } from "../suppliers/types.js";
import { competitorEnv, feedSnapshot, nightlyEmbedCompetitors, pricesAccess, sourceWarnings } from "./adapter.js";
import { matchWarning } from "./match.js";

// config.ts reads DATABASE_URL on import; the adapter needs only required() (as src/suppliers/registry.test.ts)
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const NOW = new Date("2026-11-30T12:00:00Z");
const run = (status: string, finishedAt: string | null) => ({ status, isComplete: true, finishedAt });

describe("competitorEnv", () => {
  it("reads a competitor's source and name from the env, the code when it gives no name", () => {
    expect(competitorEnv("competitor-a", { COMPETITOR_A_SOURCE: "source-a", COMPETITOR_A_NAME: "Shop A" }))
      .toEqual({ serviceSource: "source-a", name: "Shop A" });
    expect(competitorEnv("competitor-b", { COMPETITOR_B_SOURCE: "" })).toEqual({ serviceSource: undefined, name: "competitor-b" });
  });
});

describe("pricesAccess", () => {
  const SERVICE = { SCRAPER_API_URL: "https://scraper.example", SCRAPER_API_KEY: "key" };

  it("gives the sources the env names, and a broken one costs only its competitor the prices", () => {
    expect(pricesAccess({ ...SERVICE, COMPETITOR_A_SOURCE: "source-a", COMPETITOR_B_SOURCE: "", COMPETITOR_C_SOURCE: "Shop C!", COMPETITOR_G_SOURCE: "source_g" }))
      .toEqual({
        baseUrl: "https://scraper.example", apiKey: "key", sources: { "competitor-a": "source-a", "competitor-g": "source_g" },
        broken: ["COMPETITOR_C_SOURCE"],
      });
  });

  it("stops without the service's address or key", () => {
    expect(() => pricesAccess({ ...SERVICE, SCRAPER_API_URL: "" })).toThrow("SCRAPER_API_URL");
    expect(() => pricesAccess({ ...SERVICE, SCRAPER_API_KEY: undefined })).toThrow("SCRAPER_API_KEY");
  });
});

describe("nightlyEmbedCompetitors", () => {
  const both = ["competitor-a", "competitor-b"] as const;

  it("takes a competitor only while its variable is on, with a line on each left out", () => {
    const lines: string[] = [];
    const log = (line: string) => lines.push(line);
    expect(nightlyEmbedCompetitors([...both], log, { COMPETITOR_A_NIGHTLY_EMBED: " On ", COMPETITOR_B_NIGHTLY_EMBED: "yes" }))
      .toEqual(["competitor-a"]);
    expect(nightlyEmbedCompetitors([...both], log, { COMPETITOR_A_NIGHTLY_EMBED: "" })).toEqual([]);
    expect(lines).toEqual([
      "competitor-b: COMPETITOR_B_NIGHTLY_EMBED is not on, no vectors without --only competitor-b",
      "competitor-a: COMPETITOR_A_NIGHTLY_EMBED is not on, no vectors without --only competitor-a",
      "competitor-b: COMPETITOR_B_NIGHTLY_EMBED is not on, no vectors without --only competitor-b",
    ]);
  });
});

describe("sourceWarnings", () => {
  it("says nothing of an enabled source whose last run succeeded within two weeks, or is running", () => {
    expect(sourceWarnings({ name: "a", isEnabled: true, lastRun: run("succeeded", "2026-11-25T00:00:00.000Z") }, NOW)).toEqual([]);
    expect(sourceWarnings({ name: "a", isEnabled: true, lastRun: run("running", null) }, NOW)).toEqual([]);
  });

  it("warns of a source disabled, failed, never run or not run for over two weeks", () => {
    expect(sourceWarnings({ name: "a", isEnabled: false, lastRun: run("failed", "2026-11-01T00:00:00.000Z") }, NOW)).toEqual([
      "the service's owner disabled the source, its records are not renewed",
      "the service's last run of the source failed",
      "the service's last run ended over 14 days ago",
    ]);
    expect(sourceWarnings({ name: "a", isEnabled: true, lastRun: null }, NOW)).toEqual(["the collection service never ran the source"]);
  });
});

describe("feedSnapshot", () => {
  const catalog = (models: number, live: number): NormalizedCatalog => ({
    models: Array.from({ length: models }, () => ({}) as NormalizedCatalog["models"][number]),
    techniques: [], raw: Array.from({ length: live }, (_, index) => ({ feed: "items", externalId: String(index), payload: {} })),
    fetched: { items: live }, checks: {}, examples: {}, warnings: [],
  });

  it("takes a feed read to its end as complete while the parser reads most of its live records", () => {
    expect(feedSnapshot(catalog(8, 10), ["w"])).toMatchObject({ isComplete: true, warnings: ["w"] });
  });

  it("marks nothing inactive when the feed has nothing live or too few records read as products", () => {
    expect(feedSnapshot(catalog(0, 0), [])).toMatchObject({
      isComplete: false, warnings: ["the collection service has no live record of the source"],
    });
    expect(feedSnapshot(catalog(7, 10), [])).toMatchObject({ isComplete: false, warnings: ["7 products read of 10 live records"] });
  });
});

describe("matchWarning", () => {
  it("warns when a run keeps under half of a hundred pairs or more", () => {
    const warn = (before: [number, number], now: [number, number]) => matchWarning({
      before: { byCode: before[0], byEan: before[1] }, pairs: { byCode: now[0], byEan: now[1] },
    });
    expect(warn([200, 0], [40, 0])).toBe("pairs by code fell from 200 to 40: the suppliers' codes or the competitor's pages changed");
    // The EANs take over most of what the codes lost, and the codes are still worth a look
    expect(warn([200, 10], [40, 150])).toMatch(/^pairs by code fell from 200 to 40/);
    expect(warn([0, 300], [0, 100])).toBe(
      "pairs by code and EAN fell from 300 to 100: the suppliers' EANs or the competitor's pages changed");
    expect(warn([200, 0], [120, 0])).toBeNull();
    expect(warn([90, 0], [0, 0])).toBeNull();
    // A code known at last takes the EAN's pairs over
    expect(warn([0, 300], [290, 10])).toBeNull();
  });
});
