import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CompetitorCard, draftOf, fetchCompetitorSettings, isConnected, isNameValid, lastSavedOf, saveCompetitorSettings, turnedOn,
} from "./competitor-settings-api";

const card: CompetitorCard = {
  code: "competitor-c", name: "Shop C", isSetUp: true, hasSource: true, server: { serviceSource: "source-c", photoHosts: ["img.example.com"] },
  isImportOn: true, isNightlyEmbedOn: false, updatedAt: null, updatedBy: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("turnedOn", () => {
  it("names only the switches a save turns on: one on already, or turned off, asks nothing", () => {
    expect(turnedOn(card, draftOf(card, {}))).toEqual([]);
    expect(turnedOn(card, draftOf(card, { isImportOn: false }))).toEqual([]);
    expect(turnedOn(card, draftOf(card, { isNightlyEmbedOn: true }))).toEqual(["embed"]);
    expect(turnedOn({ ...card, isImportOn: false }, draftOf(card, { isNightlyEmbedOn: true }))).toEqual(["import", "embed"]);
  });
});

describe("draftOf", () => {
  it("keeps what was typed over fresh values, and never brings back a switch another admin turned off", () => {
    const fresh = { ...card, name: "Shop", isImportOn: false };
    expect(draftOf(fresh, { name: "Shop C2" })).toEqual({ name: "Shop C2", isImportOn: false, isNightlyEmbedOn: false });
  });

  it("drops an import turned on before the source was taken away", () => {
    expect(draftOf({ ...card, hasSource: false, isImportOn: false }, { isImportOn: true }).isImportOn).toBe(false);
  });
});

describe("isNameValid", () => {
  it("takes 1 to 80 characters", () => {
    expect(["Shop", " ", "", "a".repeat(80), "a".repeat(81)].map(isNameValid)).toEqual([true, false, false, true, false]);
  });
});

describe("isConnected", () => {
  it("holds for a site set up, read from the server's env, or with its paid vectors on", () => {
    const none = { ...card, isSetUp: false, hasSource: false, isNightlyEmbedOn: false };
    expect([none, { ...none, isSetUp: true }, { ...none, hasSource: true }, { ...none, isNightlyEmbedOn: true }].map(isConnected))
      .toEqual([false, true, true, true]);
  });
});

describe("lastSavedOf", () => {
  const early = { updatedAt: "2026-12-29T10:00:00.000Z", updatedBy: "first" };
  const late = { updatedAt: "2026-12-30T10:00:00.000Z", updatedBy: "second" };

  it("names the later save of the two, whichever part it was of", () => {
    expect(lastSavedOf(early, late)).toEqual({ at: late.updatedAt, login: "second" });
    expect(lastSavedOf(late, early)).toEqual({ at: late.updatedAt, login: "second" });
  });

  it("passes over what was never saved on the screen", () => {
    expect(lastSavedOf(card, undefined)).toBeNull();
    expect(lastSavedOf(card, early)).toEqual({ at: early.updatedAt, login: "first" });
  });
});

describe("the calls", () => {
  it("read the competitors and send only the name, the switches and what the admin saw", async () => {
    const answer = { competitors: [card], limits: { translateUsd: 1.5, embedUsd: null } };
    const fetchMock = vi.fn((_url: string, init?: RequestInit) => Promise.resolve(Response.json(init?.method === "PUT" ? card : answer)));
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchCompetitorSettings(new AbortController().signal)).resolves.toEqual(answer);
    await expect(saveCompetitorSettings("competitor-c", draftOf(card, { name: " Shop C ", isImportOn: false }), card)).resolves.toEqual(card);
    expect(fetchMock.mock.calls[1]?.[0]).toBe("/api/admin/competitors/competitor-c/settings");
    expect(fetchMock.mock.calls[1]?.[1]?.body).toBe(
      '{"name":"Shop C","isImportOn":false,"isNightlyEmbedOn":false,"seen":{"name":"Shop C","serviceSource":"source-c","isImportOn":true,"isNightlyEmbedOn":false}}');
  });
});
