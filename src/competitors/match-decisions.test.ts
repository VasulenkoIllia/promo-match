import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { decideMatch, MAX_MATCHES, type PairSide } from "./match-decisions.js";
import { MatchesFull, MatchInputError, MatchNotFound } from "./match-errors.js";

const competitor = (id: number, isActive = true): PairSide => ({ id, isActive, source: { kind: "competitor" } });
const supplier = (id: number, isActive = true): PairSide => ({ id, isActive, source: { kind: "supplier" } });
const PAIR = { competitorModelId: 21, modelId: 3 };
// The last word holds: over an earlier one of the same pair too
const wordOf = (isSame: boolean) => ({ create: { ...PAIR, isSame }, update: { isSame, decidedAt: expect.any(Date) as Date } });

function dbWith(models: PairSide[], { hasPair = false, pairs = 0 } = {}) {
  const create = vi.fn(() => Promise.resolve({}));
  const deleteMany = vi.fn(() => Promise.resolve({ count: 1 }));
  const upsert = vi.fn(() => Promise.resolve({}));
  const tx = {
    $executeRaw: vi.fn(() => Promise.resolve(1)),
    productModel: { findMany: () => Promise.resolve(models) },
    competitorMatch: { findUnique: () => Promise.resolve(hasPair ? { modelId: 3 } : null), count: () => Promise.resolve(pairs), create, deleteMany },
    competitorMatchDecision: { upsert },
  };
  const db = { $transaction: (work: (client: typeof tx) => unknown) => work(tx) } as unknown as PrismaClient;
  return { db, lock: tx.$executeRaw, create, deleteMany, upsert };
}

describe("decideMatch", () => {
  it("puts the pair and keeps the word, from the card of either side", async () => {
    for (const ids of [[21, 3], [3, 21]] as [number, number][]) {
      const { db, lock, create, upsert } = dbWith([supplier(3), competitor(21)]);
      await decideMatch(db, ids, true);
      expect(create).toHaveBeenCalledExactlyOnceWith({ data: { ...PAIR, method: "manual" } });
      expect(upsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(wordOf(true)));
      // An import that writes the pairs meanwhile would undo it
      expect(lock).toHaveBeenCalledOnce();
      expect(lock.mock.invocationCallOrder[0]).toBeLessThan(create.mock.invocationCallOrder[0] ?? 0);
    }
  });

  it("keeps the word on a pair the import gives already, its method untouched", async () => {
    const { db, create, upsert } = dbWith([supplier(3), competitor(21)], { hasPair: true, pairs: MAX_MATCHES });
    await decideMatch(db, [3, 21], true);
    expect(create).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalledOnce();
  });

  it("takes a pair off, of a product off sale too, and keeps the word for the imports to come", async () => {
    const { db, deleteMany, upsert } = dbWith([supplier(3, false), competitor(21)]);
    await decideMatch(db, [3, 21], false);
    expect(deleteMany).toHaveBeenCalledExactlyOnceWith({ where: PAIR });
    expect(upsert).toHaveBeenCalledExactlyOnceWith(expect.objectContaining(wordOf(false)));
  });

  it("refuses two of one side, a product that is gone or off sale, and one with all the pairs its card shows", async () => {
    const refused = async (models: PairSide[], ids: [number, number], pairs = 0) => {
      const { db, create, upsert } = dbWith(models, { pairs });
      const error: unknown = await decideMatch(db, ids, true).catch((caught: unknown) => caught);
      expect(create).not.toHaveBeenCalled();
      expect(upsert).not.toHaveBeenCalled();
      return error;
    };
    expect(await refused([supplier(3), supplier(4)], [3, 4])).toBeInstanceOf(MatchInputError);
    expect(await refused([supplier(3)], [3, 3])).toBeInstanceOf(MatchInputError);
    expect(await refused([supplier(3)], [3, 21])).toBeInstanceOf(MatchNotFound);
    expect(await refused([supplier(3), competitor(21, false)], [3, 21])).toBeInstanceOf(MatchNotFound);
    expect(await refused([supplier(3), competitor(21)], [3, 21], MAX_MATCHES)).toBeInstanceOf(MatchesFull);
  });
});
