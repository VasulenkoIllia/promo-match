import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  type CompetitorSettings, envName, envSettings, namedSources, nightlyEmbedCompetitors, readCompetitorSettings, settingsOf,
} from "./settings.js";
import { COMPETITOR_CODES, type CompetitorCode } from "./supplier-codes.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const settings = (patch: Partial<CompetitorSettings>): CompetitorSettings =>
  ({ serviceSource: null, photoHosts: null, isImportOn: false, isNightlyEmbedOn: false, isInDatabase: true, ...patch });

const dbWith = (rows: object[]) => ({ competitorSettings: { findMany: () => Promise.resolve(rows) } }) as unknown as PrismaClient;

describe("envSettings", () => {
  it("reads a source named as an import turned on, and the vectors only of the word on", () => {
    expect(envSettings("competitor-a", {
      COMPETITOR_A_SOURCE: "source-a", COMPETITOR_A_PHOTO_HOSTS: " img.example.com ", COMPETITOR_A_NIGHTLY_EMBED: " On ",
    })).toEqual({ serviceSource: "source-a", photoHosts: "img.example.com", isImportOn: true, isNightlyEmbedOn: true, isInDatabase: false });
    expect(envSettings("competitor-b", { COMPETITOR_B_SOURCE: "", COMPETITOR_B_PHOTO_HOSTS: "  ", COMPETITOR_B_NIGHTLY_EMBED: "yes" }))
      .toEqual(settings({ isInDatabase: false }));
  });

  it("says no name when the env gives none", () => {
    expect(envName("competitor-a", { COMPETITOR_A_NAME: " Shop A " })).toBe("Shop A");
    expect(envName("competitor-a", { COMPETITOR_A_NAME: " " })).toBeNull();
  });
});

describe("readCompetitorSettings", () => {
  const env = {
    COMPETITOR_A_SOURCE: "env-a", COMPETITOR_A_PHOTO_HOSTS: "img.example.com", COMPETITOR_A_NIGHTLY_EMBED: "on", COMPETITOR_B_SOURCE: "env-b",
  };

  it("takes a competitor of the database whole: what is off or empty there never comes back from the env", async () => {
    const row = { serviceSource: null, photoHosts: null, isImportOn: false, isNightlyEmbedOn: false, source: { code: "competitor-a" } };
    const read = await readCompetitorSettings(dbWith([row]), env);
    expect(read.get("competitor-a")).toEqual(settings({}));
    expect(read.get("competitor-b")).toEqual(settings({ serviceSource: "env-b", isImportOn: true, isInDatabase: false }));
  });

  it("works from the database alone, every competitor the code knows in its order", async () => {
    const row = { serviceSource: "source-c", photoHosts: "img.example.com", isImportOn: true, isNightlyEmbedOn: true, source: { code: "competitor-c" } };
    const read = await readCompetitorSettings(dbWith([row]), {});
    expect([...read.keys()]).toEqual([...COMPETITOR_CODES]);
    expect(read.get("competitor-c")).toEqual(settings({ serviceSource: "source-c", photoHosts: "img.example.com", isImportOn: true, isNightlyEmbedOn: true }));
    expect(read.get("competitor-d")).toEqual(settings({ isInDatabase: false }));
  });
});

describe("settingsOf", () => {
  it("takes a competitor nobody set up as turned off", () => {
    expect(settingsOf("competitor-g", new Map())).toEqual(settings({ isInDatabase: false }));
  });
});

describe("namedSources", () => {
  it("gives the sources named, whatever the switches say, and a broken one costs only its competitor", () => {
    expect(namedSources(new Map<CompetitorCode, CompetitorSettings>([
      ["competitor-a", settings({ serviceSource: "source-a" })],
      ["competitor-b", settings({})],
      ["competitor-c", settings({ serviceSource: "Shop C!", isInDatabase: false })],
    ]))).toEqual({ sources: { "competitor-a": "source-a" }, broken: ["competitor-c"] });
  });
});

describe("nightlyEmbedCompetitors", () => {
  it("takes a competitor only while its nightly vectors are on, with a line on each left out", () => {
    const lines: string[] = [];
    const all = new Map<CompetitorCode, CompetitorSettings>([["competitor-a", settings({ isNightlyEmbedOn: true })], ["competitor-b", settings({})]]);
    expect(nightlyEmbedCompetitors(["competitor-a", "competitor-b", "competitor-z"], all, (line) => lines.push(line))).toEqual(["competitor-a"]);
    expect(lines).toEqual(["competitor-b: nightly vectors are off, none without --only competitor-b"]);
  });
});
