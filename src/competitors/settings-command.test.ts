import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { envSettings } from "./settings.js";
import { carriedOver, runCompetitorSettings, settingsCommand } from "./settings-command.js";
import { COMPETITOR_CODES } from "./supplier-codes.js";

vi.mock("../config.js", () => ({ config: { postgresDb: undefined }, ConfigError: class extends Error {}, required: () => "" }));

afterEach(() => vi.unstubAllEnvs());

const fromEnv = (env: NodeJS.ProcessEnv) => new Map(COMPETITOR_CODES.map((code) => [code, envSettings(code, env)]));

describe("settingsCommand", () => {
  it("reads the three commands", () => {
    expect(settingsCommand(["list"])).toEqual({ kind: "list" });
    expect(settingsCommand(["from-env"])).toEqual({ kind: "from-env", isDryRun: false });
    expect(settingsCommand(["from-env", "--dry-run"])).toEqual({ kind: "from-env", isDryRun: true });
    expect(settingsCommand(["set", "competitor-b", "--source", "source-b", "--photo-hosts", "img.example.com/, www.example.com/$SHOP/media/", "--name", " Shop B "]))
      .toEqual({
        kind: "set", code: "competitor-b",
        values: { serviceSource: "source-b", photoHosts: "img.example.com,www.example.com/$SHOP/media/", name: "Shop B" },
      });
    expect(settingsCommand(["set", "competitor-b", "--source", "none", "--photo-hosts", "none"]))
      .toEqual({ kind: "set", code: "competitor-b", values: { serviceSource: null, photoHosts: null } });
    expect(settingsCommand(["set", "competitor-b", "--name", "Shop B"])).toEqual({ kind: "set", code: "competitor-b", values: { name: "Shop B" } });
  });

  it.each([
    [[]], [["drop"]], [["list", "--dry-run"]], [["list", "competitor-a"]], [["set"]], [["set", "competitor-a"]], [["set", "axpol", "--source", "a"]],
    [["set", "competitor-a", "--source", "a", "--dry-run"]], [["from-env", "--source", "a"]], [["set", "competitor-a", "--password", "a"]],
  ])("refuses %j", (argv) => {
    expect(() => settingsCommand(argv)).toThrow();
  });

  it("refuses a source, a photo host or a name out of its form before anything is written", () => {
    const set = (...values: string[]) => () => settingsCommand(["set", "competitor-a", ...values]);
    expect(set("--source", "Shop A!")).toThrow("is no source name");
    for (const host of ["127.0.0.1", "localhost", "http://img.example.com", "img.example.com:8080", "*.example.com", "img.example.com/a/../"]) {
      expect(set("--photo-hosts", host), host).toThrow("is no photo host");
    }
    expect(set("--photo-hosts", " , ")).toThrow("are not set");
    expect(set("--name", " ")).toThrow("competitor-a: a competitor's name");
  });
});

describe("carriedOver", () => {
  it("carries each switch as the env had it, and turns nothing on", () => {
    const env = {
      COMPETITOR_A_SOURCE: "source-a", COMPETITOR_A_NAME: "Shop A", COMPETITOR_A_PHOTO_HOSTS: "img.example.com", COMPETITOR_A_NIGHTLY_EMBED: "on",
      COMPETITOR_B_SOURCE: "source-b", COMPETITOR_C_PHOTO_HOSTS: "img.example.org", COMPETITOR_D_NAME: "Shop D",
    };
    expect(carriedOver(fromEnv(env), env)).toEqual([
      { code: "competitor-a", name: "Shop A", settings: { serviceSource: "source-a", photoHosts: "img.example.com", isImportOn: true, isNightlyEmbedOn: true } },
      { code: "competitor-b", name: null, settings: { serviceSource: "source-b", photoHosts: null, isImportOn: true, isNightlyEmbedOn: false } },
      { code: "competitor-c", name: null, settings: { serviceSource: null, photoHosts: "img.example.org", isImportOn: false, isNightlyEmbedOn: false } },
    ]);
  });

  it("leaves a competitor of the database alone", () => {
    const env = { COMPETITOR_A_SOURCE: "source-a" };
    const settings = fromEnv(env).set("competitor-a", { serviceSource: null, photoHosts: null, isImportOn: false, isNightlyEmbedOn: false, isInDatabase: true });
    expect(carriedOver(settings, env)).toEqual([]);
  });

  it("stops at a value that does not parse, and at one source named twice", () => {
    expect(() => carriedOver(fromEnv({ COMPETITOR_A_SOURCE: "a", COMPETITOR_B_SOURCE: "a" }), {})).toThrow("the source a is competitor-b's");
    expect(() => carriedOver(fromEnv({ COMPETITOR_A_SOURCE: "Shop A!" }), {})).toThrow("is no source name");
    expect(() => carriedOver(fromEnv({ COMPETITOR_A_SOURCE: "a", COMPETITOR_B_PHOTO_HOSTS: "10.0.0.5" }), {})).toThrow("is no photo host");
  });
});

describe("runCompetitorSettings", () => {
  function fakeDb(rows: object[] = []) {
    const upsert = vi.fn<(args: object) => Promise<{ id: number; name: string }>>(() => Promise.resolve({ id: 7, name: "Shop" }));
    const create = vi.fn<(args: object) => Promise<void>>(() => Promise.resolve());
    const db = {
      $queryRaw: () => Promise.resolve([{ name: "test" }]),
      competitorSettings: { findMany: () => Promise.resolve(rows) },
      source: { upsert, findMany: () => Promise.resolve([]) },
      $transaction: (work: (transaction: object) => Promise<void>) => work({ source: { upsert }, competitorSettings: { create } }),
    };
    return { db: db as unknown as PrismaClient, upsert, create };
  }
  const log = () => undefined;

  it("writes nothing in a dry run, and the env's competitors without it", async () => {
    vi.stubEnv("COMPETITOR_A_SOURCE", "source-a");
    vi.stubEnv("COMPETITOR_A_NAME", "Shop A");
    const { db, upsert, create } = fakeDb();
    await runCompetitorSettings(db, ["from-env", "--dry-run"], log);
    expect(upsert).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    await runCompetitorSettings(db, ["from-env"], log);
    expect(upsert).toHaveBeenCalledExactlyOnceWith({
      where: { code: "competitor-a" }, create: { code: "competitor-a", name: "Shop A", kind: "competitor" }, update: { name: "Shop A" }, select: { id: true },
    });
    expect(create).toHaveBeenCalledExactlyOnceWith({
      data: { sourceId: 7, serviceSource: "source-a", photoHosts: null, isImportOn: true, isNightlyEmbedOn: false },
    });
  });

  it("sets a new competitor up with no switch turned on", async () => {
    const { db, upsert } = fakeDb();
    await runCompetitorSettings(db, ["set", "competitor-b", "--source", "source-b"], log);
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({
      create: { code: "competitor-b", name: "competitor-b", kind: "competitor", competitor: { create: { serviceSource: "source-b" } } },
    });
    expect(JSON.stringify(upsert.mock.calls)).not.toMatch(/isImportOn|isNightlyEmbedOn/);
  });

  it("turns both paid switches off with another source or none, and leaves them be otherwise", async () => {
    const saved = { serviceSource: "source-b", photoHosts: null, isImportOn: true, isNightlyEmbedOn: true, source: { code: "competitor-b" } };
    const off = { isImportOn: false, isNightlyEmbedOn: false };
    for (const [values, update] of [
      [["--source", "source-b2"], { serviceSource: "source-b2", ...off }], [["--source", "none"], { serviceSource: null, ...off }],
      [["--source", "source-b"], { serviceSource: "source-b" }], [["--photo-hosts", "img.example.com"], { photoHosts: "img.example.com" }],
    ] as const) {
      const { db, upsert } = fakeDb([saved]);
      await runCompetitorSettings(db, ["set", "competitor-b", ...values], log);
      expect(upsert.mock.calls[0]?.[0], values.join(" ")).toMatchObject({ update: { competitor: { upsert: { update } } } });
      expect(JSON.stringify(upsert.mock.calls).includes("isImportOn"), values.join(" ")).toBe("isImportOn" in update);
    }
  });

  it("names a new competitor as the env does, when the command does not", async () => {
    vi.stubEnv("COMPETITOR_B_NAME", "Shop B");
    const { db, upsert } = fakeDb();
    await runCompetitorSettings(db, ["set", "competitor-b", "--source", "source-b"], log);
    expect(upsert.mock.calls[0]?.[0]).toMatchObject({ create: { name: "Shop B" }, update: {} });
  });

  it("sets nothing over a competitor still read from the env, nor another's source", async () => {
    vi.stubEnv("COMPETITOR_A_SOURCE", "source-a");
    const { db, upsert } = fakeDb();
    await expect(runCompetitorSettings(db, ["set", "competitor-a", "--name", "Shop A"], log)).rejects.toThrow("carry it over first");
    await expect(runCompetitorSettings(db, ["set", "competitor-b", "--source", "source-a"], log)).rejects.toThrow("is competitor-a's");
    expect(upsert).not.toHaveBeenCalled();
  });
});
