import { afterEach, describe, expect, it, vi } from "vitest";
import type { NormalizedCatalog } from "../suppliers/types.js";
import { competitorAdapter, feedSnapshot, nightlyCompetitors, pricesAccess, sourceWarnings } from "./adapter.js";
import { matchWarning } from "./match.js";
import type { CompetitorSettings } from "./settings.js";
import type { CompetitorCode } from "./supplier-codes.js";

// config.ts reads DATABASE_URL on import; the adapter needs only required() (as src/suppliers/registry.test.ts)
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const NOW = new Date("2026-11-30T12:00:00Z");
const run = (status: string, finishedAt: string | null) => ({ status, isComplete: true, finishedAt });

const settings = (patch: Partial<CompetitorSettings>): CompetitorSettings =>
  ({ serviceSource: "source-a", photoHosts: null, isImportOn: true, isNightlyEmbedOn: false, isInDatabase: true, ...patch });

afterEach(() => vi.unstubAllEnvs());

describe("pricesAccess", () => {
  const SERVICE = { SCRAPER_API_URL: "https://scraper.example", SCRAPER_API_KEY: "key" };

  it("gives the service's address and key, and stops without either", () => {
    expect(pricesAccess(SERVICE)).toEqual({ baseUrl: "https://scraper.example", apiKey: "key" });
    expect(() => pricesAccess({ ...SERVICE, SCRAPER_API_URL: "" })).toThrow("SCRAPER_API_URL");
    expect(() => pricesAccess({ ...SERVICE, SCRAPER_API_KEY: undefined })).toThrow("SCRAPER_API_KEY");
  });
});

describe("competitorAdapter", () => {
  it("leaves the name of a competitor set up in the database to it, and names one of the env", () => {
    vi.stubEnv("COMPETITOR_A_NAME", "Shop A");
    expect(competitorAdapter("competitor-a", settings({})).source).toMatchObject({ code: "competitor-a", isNameKept: true });
    expect(competitorAdapter("competitor-a", settings({ isInDatabase: false })).source)
      .toEqual({ code: "competitor-a", name: "Shop A", kind: "competitor", isNameKept: false });
  });
});

describe("nightlyCompetitors", () => {
  const all = new Map<CompetitorCode, CompetitorSettings>([
    ["competitor-a", settings({})],
    ["competitor-b", settings({ isImportOn: false })],
    ["competitor-c", settings({ serviceSource: null, isImportOn: false })],
  ]);
  const isDue = (code: CompetitorCode) => ["competitor-a", "competitor-b", "competitor-c"].includes(code);

  it("reads a competitor with a source and its nightly import on, with a line on each left out", () => {
    vi.stubEnv("SCRAPER_API_URL", "https://scraper.example");
    const lines: string[] = [];
    const read = nightlyCompetitors(all, (line) => lines.push(line), isDue);
    expect(read.map((adapter) => adapter.source.code)).toEqual(["competitor-a"]);
    expect(lines).toEqual([
      "competitor-b: its nightly import is off, not read without --only competitor-b",
      "competitor-c: no source of the collection service is set, not read",
      "competitors: competitor-a",
    ]);
  });

  it("reads none without the service's address, and says nothing in an hour with none due", () => {
    vi.stubEnv("SCRAPER_API_URL", "");
    const lines: string[] = [];
    expect(nightlyCompetitors(all, (line) => lines.push(line), isDue)).toEqual([]);
    expect(nightlyCompetitors(all, (line) => lines.push(line), () => false)).toEqual([]);
    expect(lines).toEqual(["competitors: SCRAPER_API_URL is not set, none read"]);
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
