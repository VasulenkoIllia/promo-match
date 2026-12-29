import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import {
  competitorCard, CompetitorConflictError, CompetitorInputError, competitorName, createCompetitorSettingsService, runLimitsFromEnv, type SourceRow,
} from "./settings-service.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const SAVED = {
  serviceSource: "source-a", photoHosts: "img.example.com,www.example.com/media/", isImportOn: true, isNightlyEmbedOn: false,
  updatedAt: new Date("2026-12-29T20:00:00Z"), updatedById: 1, updatedBy: { login: "boss" },
};
const row = (patch: Partial<typeof SAVED> | { updatedById: null; updatedBy: null } = {}): SourceRow =>
  ({ name: "Shop A", competitor: { ...SAVED, ...patch } });
const LIMITS = { translateUsd: 0.5, embedUsd: 5 };
const SEEN = { name: "Shop", serviceSource: "source-a", isImportOn: false, isNightlyEmbedOn: false };
const INPUT = { name: " Shop A ", isImportOn: true, isNightlyEmbedOn: false, seen: SEEN };

describe("competitorCard", () => {
  it("shows a competitor of the database and who saved it last", () => {
    expect(competitorCard("competitor-a", row(), {})).toEqual({
      code: "competitor-a", name: "Shop A", isSetUp: true, hasSource: true,
      server: { serviceSource: "source-a", photoHosts: ["img.example.com", "www.example.com/media/"] }, isImportOn: true, isNightlyEmbedOn: false, updatedAt: "2026-12-29T20:00:00.000Z", updatedBy: "boss",
    });
    expect(competitorCard("competitor-a", row({ updatedById: null, updatedBy: null }), {})).toMatchObject({ updatedAt: null, updatedBy: null });
  });

  it("shows a competitor of the env as it is read, and one nobody set up as turned off", () => {
    const env = { COMPETITOR_B_SOURCE: "source-b", COMPETITOR_B_NAME: "Shop B" };
    expect(competitorCard("competitor-b", undefined, env)).toMatchObject({
      name: "Shop B", isSetUp: false, hasSource: true, server: { serviceSource: "source-b" }, isImportOn: true,
    });
    expect(competitorCard("competitor-b", { name: "Shop", competitor: null }, env)).toMatchObject({ name: "Shop", isSetUp: false });
    expect(competitorCard("competitor-c", undefined, env)).toEqual({
      code: "competitor-c", name: "competitor-c", isSetUp: false, hasSource: false, server: { serviceSource: null, photoHosts: [] },
      isImportOn: false, isNightlyEmbedOn: false, updatedAt: null, updatedBy: null,
    });
  });
});

describe("competitorName", () => {
  it("trims a name and refuses an empty, long or many-line one", () => {
    expect(competitorName(" Shop A ")).toBe("Shop A");
    for (const name of ["  ", "a".repeat(81), "Shop\nA", "Shop\u0000"]) expect(() => competitorName(name)).toThrow(CompetitorInputError);
  });
});

describe("runLimitsFromEnv", () => {
  it("gives what the client pays, never the list price, a part of a cent up", () => {
    expect(runLimitsFromEnv(3, { TRANSLATE_BUDGET_USD: "0.5", EMBED_BUDGET_USD: "5" })).toEqual({ translateUsd: 1.5, embedUsd: 15 });
    expect(runLimitsFromEnv(2.5, { TRANSLATE_BUDGET_USD: "0.33" }).translateUsd).toBe(0.83);
  });

  it("gives no limit for one unset or broken, which the jobs do not spend by either", () => {
    expect(runLimitsFromEnv(3, { TRANSLATE_BUDGET_USD: "", EMBED_BUDGET_USD: "all" })).toEqual({ translateUsd: null, embedUsd: null });
  });
});

describe("the service's save", () => {
  // The rows still as seen: by the name, by the switches and the source
  function setUp(found: object | null, { named = 1, matched = 1 } = {}) {
    const rename = vi.fn<(args: object) => Promise<{ count: number }>>(() => Promise.resolve({ count: named }));
    const findUniqueOrThrow = () => Promise.resolve({ code: "competitor-a", ...row() });
    const updateMany = vi.fn<(args: object) => Promise<{ count: number }>>(() => Promise.resolve({ count: matched }));
    const db = {
      source: { findFirst: () => Promise.resolve(found) },
      $transaction: (work: (transaction: object) => Promise<object>) => work({
        source: { updateMany: rename, findUniqueOrThrow }, competitorSettings: { updateMany },
      }),
    } as unknown as PrismaClient;
    return { service: createCompetitorSettingsService(db, LIMITS), rename, updateMany };
  }

  it("writes the name and the switches with who saved them, and never the source or the photo hosts", async () => {
    const { service, rename, updateMany } = setUp({ id: 7 });
    const asked = { ...INPUT, serviceSource: "other", photoHosts: "evil.example" };
    expect(await service.save("competitor-a", asked, 1)).toMatchObject({ code: "competitor-a", isSetUp: true });
    expect(updateMany).toHaveBeenCalledExactlyOnceWith({
      where: { sourceId: 7, serviceSource: "source-a", isImportOn: false, isNightlyEmbedOn: false },
      data: { isImportOn: true, isNightlyEmbedOn: false, updatedAt: expect.any(Date) as Date, updatedById: 1 },
    });
    expect(rename).toHaveBeenCalledExactlyOnceWith({ where: { id: 7, name: "Shop" }, data: { name: "Shop A" } });
  });

  // The error leaves the transaction, which takes the name back with it
  it("refuses a save when the settings or the name it changes are no longer as the admin saw them", async () => {
    for (const rows of [{ matched: 0 }, { named: 0 }]) {
      const { service } = setUp({ id: 7 }, rows);
      await expect(service.save("competitor-a", INPUT, 1)).rejects.toThrow(CompetitorConflictError);
    }
  });

  it("never writes a name the admin left alone, over another's rename", async () => {
    const { service, rename, updateMany } = setUp({ id: 7 }, { named: 0 });
    await service.save("competitor-a", { ...INPUT, name: "Shop" }, 1);
    expect(rename).not.toHaveBeenCalled();
    expect(updateMany).toHaveBeenCalledTimes(1);
  });

  it("refuses an import without a source, and a competitor unknown or not set up", async () => {
    const noSource = setUp({ id: 7 });
    const seen = { ...SEEN, serviceSource: null };
    await expect(noSource.service.save("competitor-a", { ...INPUT, seen }, 1)).rejects.toThrow(CompetitorInputError);
    await noSource.service.save("competitor-a", { ...INPUT, isImportOn: false, seen }, 1);
    expect(noSource.updateMany).toHaveBeenCalledTimes(1);
    const missing = setUp(null);
    expect(await missing.service.save("competitor-a", INPUT, 1)).toBeNull();
    expect(await missing.service.save("axpol", INPUT, 1)).toBeNull();
    expect(missing.updateMany).not.toHaveBeenCalled();
  });
});
