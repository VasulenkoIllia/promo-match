import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { type FoundPair, matchProducts, pairChanges, type PairDecision, wantedPairs } from "./match.js";

const pair = (competitorModelId: number, modelId: number, method: FoundPair["method"]): FoundPair => ({ competitorModelId, modelId, method });
const said = (competitorModelId: number, modelId: number, isSame: boolean): PairDecision => ({ competitorModelId, modelId, isSame });

describe("wantedPairs", () => {
  it("keeps the EAN for a product no code paired", () => {
    expect(wantedPairs([pair(1, 10, "code"), pair(1, 11, "ean"), pair(2, 12, "ean")], []))
      .toEqual([pair(1, 10, "code"), pair(2, 12, "ean")]);
  });

  it("adds a pair a person put beside the others, and names the code or the EAN where one gives it too", () => {
    const decisions = [said(1, 10, true), said(1, 20, true), said(2, 12, true), said(3, 30, true)];
    expect(wantedPairs([pair(1, 10, "code"), pair(2, 12, "ean")], decisions))
      .toEqual([pair(1, 10, "code"), pair(2, 12, "ean"), pair(1, 20, "manual"), pair(3, 30, "manual")]);
  });

  it("leaves out a pair a person took off, by the code and by the EAN both, and gives the product its other EAN", () => {
    const found = [pair(1, 10, "code"), pair(1, 10, "ean"), pair(1, 11, "ean")];
    expect(wantedPairs(found, [said(1, 10, false)])).toEqual([pair(1, 11, "ean")]);
  });
});

describe("pairChanges", () => {
  it("writes what is new or found another way, removes what nothing gives, and leaves the rest alone", () => {
    const held = [pair(1, 10, "code"), pair(2, 12, "ean"), pair(3, 30, "manual")];
    const wanted = [pair(1, 10, "code"), pair(3, 30, "code"), pair(4, 40, "code")];
    expect(pairChanges(held, wanted)).toEqual({
      removed: [pair(2, 12, "ean")], written: [pair(3, 30, "code"), pair(4, 40, "code")], added: 1,
    });
  });
});

// The import's matching over tables in memory: what the pages give each night, the decisions between the nights
describe("matchProducts", () => {
  function nights(decisions: PairDecision[]) {
    let held: FoundPair[] = [];
    const removedOrWritten = (_sql: TemplateStringsArray, param: unknown) => {
      if (typeof param !== "string") return Promise.resolve(1);
      const rows = (JSON.parse(param) as { competitor_model_id: number; model_id: number; method?: FoundPair["method"] }[]);
      const isOf = (each: FoundPair) => rows.some((row) => row.competitor_model_id === each.competitorModelId && row.model_id === each.modelId);
      held = held.filter((each) => !isOf(each));
      for (const { competitor_model_id: competitorModelId, model_id: modelId, method } of rows) if (method) held.push(pair(competitorModelId, modelId, method));
      return Promise.resolve(rows.length);
    };
    const tx = {
      $executeRaw: vi.fn(removedOrWritten),
      competitorMatch: { findMany: () => Promise.resolve([...held]) },
      competitorMatchDecision: { findMany: () => Promise.resolve(decisions) },
    };
    return {
      pairs: () => held.map((each) => ({ ...each })).sort((left, right) => left.competitorModelId - right.competitorModelId || left.modelId - right.modelId),
      night: (found: FoundPair[]) => matchProducts({
        $queryRaw: vi.fn().mockResolvedValueOnce([{ named: 5 }]).mockResolvedValueOnce(found),
        $transaction: (work: (client: typeof tx) => unknown) => work(tx),
      } as unknown as PrismaClient, 1),
    };
  }

  it("keeps a pair put by hand through the nights its code comes and goes", async () => {
    const { night, pairs } = nights([said(1, 10, true)]);
    await expect(night([])).resolves.toMatchObject({ matched: 1, manual: 1, added: 1, removed: 0, pairs: { byCode: 0, byEan: 0 } });
    expect(pairs()).toEqual([pair(1, 10, "manual")]);
    await expect(night([pair(1, 10, "code")])).resolves.toMatchObject({ manual: 0, added: 0, removed: 0, pairs: { byCode: 1, byEan: 0 } });
    expect(pairs()).toEqual([pair(1, 10, "code")]);
    await expect(night([])).resolves.toMatchObject({ manual: 1, added: 0, removed: 0, before: { byCode: 1, byEan: 0 } });
    expect(pairs()).toEqual([pair(1, 10, "manual")]);
  });

  it("does not bring back a pair a person took off, and brings the code's own to what the page says", async () => {
    const { night, pairs } = nights([said(1, 10, false)]);
    await night([pair(1, 10, "code"), pair(2, 20, "code")]);
    expect(pairs()).toEqual([pair(2, 20, "code")]);
    await expect(night([pair(1, 10, "code"), pair(2, 21, "code")])).resolves.toEqual({
      named: 5, matched: 1, pairs: { byCode: 1, byEan: 0 }, before: { byCode: 1, byEan: 0 }, manual: 0, added: 1, removed: 1,
    });
    expect(pairs()).toEqual([pair(2, 21, "code")]);
  });
});
