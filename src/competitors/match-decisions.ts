// A pair put or taken off by hand (docs/integrations.md, «Ручні пари»; owner's decisions 2026-12-29 and 2026-12-30): any
// signed-in user says that a competitor's product and a supplier's model are the same product, or are not. The last word
// is kept in competitor_match_decision, which no import touches, and competitor_match is brought to it at once: what
// reads the pairs, the comparison, the cards, the search and «Наш склад», needs to know nothing of the decisions.
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";
import type { SourceKind } from "../suppliers/types.js";
import { type Pair, withPairsLocked } from "./match.js";
import { MatchesFull, MatchInputError, MatchNotFound } from "./match-errors.js";

// As many as a card lists of each side (src/catalog/matches.ts): a pair past it would be kept and never shown
export const MAX_MATCHES = 20;

export interface PairSide {
  id: number;
  isActive: boolean;
  source: { kind: SourceKind };
}

// The card may be of either side, so the two come in any order
export function pairOf(models: PairSide[]): Pair {
  const competitor = models.find((model) => model.source.kind === "competitor");
  const supplier = models.find((model) => model.source.kind === "supplier");
  if (!competitor || !supplier) throw new MatchInputError("a pair is a competitor's product and a supplier's model");
  return { competitorModelId: competitor.id, modelId: supplier.id };
}

async function put(tx: Prisma.TransactionClient, pair: Pair): Promise<void> {
  if (await tx.competitorMatch.findUnique({ where: { competitorModelId_modelId: pair }, select: { modelId: true } })) return;
  const { competitorModelId, modelId } = pair;
  const counts = [await tx.competitorMatch.count({ where: { competitorModelId } }), await tx.competitorMatch.count({ where: { modelId } })];
  if (Math.max(...counts) >= MAX_MATCHES) throw new MatchesFull(`a product has at most ${MAX_MATCHES} pairs`);
  // The next import says code or EAN where one of them gives the pair too
  await tx.competitorMatch.create({ data: { ...pair, method: "manual" } });
}

// isSame false: they are not the same product, and no import pairs them again
export async function decideMatch(db: PrismaClient, modelIds: [number, number], isSame: boolean): Promise<void> {
  await withPairsLocked(db, async (tx) => {
    const models = await tx.productModel.findMany({
      where: { id: { in: modelIds } }, select: { id: true, isActive: true, source: { select: { kind: true } } },
    });
    if (models.length < new Set(modelIds).size) throw new MatchNotFound("no such product");
    const pair = pairOf(models);
    if (isSame && models.some((model) => !model.isActive)) throw new MatchNotFound("a product off sale is not paired");
    if (isSame) await put(tx, pair);
    else await tx.competitorMatch.deleteMany({ where: pair });
    await tx.competitorMatchDecision.upsert({
      where: { competitorModelId_modelId: pair }, create: { ...pair, isSame }, update: { isSame, decidedAt: new Date() },
    });
  });
}
