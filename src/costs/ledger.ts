// The ledger of paid AI calls (docs/integrations.md, «Витрати AI»; owner's decision 2026-12-01): each paid action is a
// row of ai_cost, written where its cost is already counted at list prices (a search's answer, a run's counts), with
// the markup of the moment. Nothing is priced again here.
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

// A search's actions point at its searchId, a run's at its sync_run (the migration's ai_cost_link_check)
type SearchAction = "search_reading" | "search_vectors" | "search_feature_check";
type RunAction = "catalog_vectors" | "competitor_translation" | "competitor_vectors";
export type AiAction = SearchAction | RunAction;
export type AiProvider = "claude" | "gemini" | "voyage";

export interface Spend {
  action: AiAction;
  provider: AiProvider;
  // The provider's model: claude-haiku-5-5, gemini-embedding-2/1536
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  photos?: number;
  textChars?: number;
  // At list prices, as the code that made the call counted it
  listUsd: number;
}

// Where a row points: a search's answer, or a run of sync_run
type Link = { searchId: string } | { syncRunId: number };

// An action that cost nothing (a kept reading, a run that sent nothing) is no row
function isPaid(spend: Spend): boolean {
  return spend.listUsd > 0;
}

function rowOf(spend: Spend, markup: number, link: Link): Prisma.AiCostUncheckedCreateInput {
  return {
    action: spend.action, provider: spend.provider, model: spend.model,
    inputTokens: spend.inputTokens ?? 0, outputTokens: spend.outputTokens ?? 0, photos: spend.photos ?? 0,
    textChars: spend.textChars ?? 0, listUsd: spend.listUsd, markup, ...link,
  };
}

export interface CostLedger {
  // The paid actions of one search, once: a second write of the same search adds nothing
  recordSearch(searchId: string, spends: Spend[]): Promise<void>;
}

export function createCostLedger(db: PrismaClient, markup: number): CostLedger {
  return {
    async recordSearch(searchId, spends) {
      const rows = spends.filter(isPaid).map((spend) => rowOf(spend, markup, { searchId }));
      if (rows.length) await db.aiCost.createMany({ data: rows, skipDuplicates: true });
    },
  };
}

// The writes of a run's paid actions, for the transaction that closes the run (src/import/lock.ts, finishRun): a run
// closed twice (its close failed, then its error was written) writes its amounts over its rows
export function runCostWrites(db: PrismaClient, syncRunId: number, spends: Spend[], markup: number):
  Prisma.PrismaPromise<unknown>[] {
  return spends.filter(isPaid).map((spend) => {
    const row = rowOf(spend, markup, { syncRunId });
    return db.aiCost.upsert({ where: { syncRunId_action: { syncRunId, action: spend.action } }, create: row, update: row });
  });
}

// The markup the ledger writes a run's actions with: the worker's, read at its start (src/costs/markup.ts)
export interface RunCosts {
  spends: Spend[];
  markup: number;
}
