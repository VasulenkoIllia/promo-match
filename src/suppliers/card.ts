// The supplier's card (docs/integrations.md, «Постачальники»; decision 2026-11-29): its last runs of the import and
// the embeddings with what they did, and the discount the prices in the database were made with. The error text of a
// run had the secrets the worker knew taken out when it was written (src/import/run.ts, finishRun); the card shows its
// start only.
import type { PrismaClient } from "../generated/prisma/client.js";
import { type ModelChanges, modelChanges, type RunStatus } from "./overview.js";

export const CARD_RUNS = 20;
export const ERROR_CHARS = 300;

export interface RunView {
  id: number;
  kind: "catalog" | "embed";
  status: RunStatus;
  // ISO times
  startedAt: string;
  finishedAt: string | null;
  // What a succeeded import did to the models; null otherwise
  models: ModelChanges | null;
  // The discount an import made its prices with; null: the supplier takes none, or a run before 2026-11-29
  discountPercent: number | null;
  // What an embeddings run did; null for an import. Not what it cost: the list price stays on the server (the owner's
  // report, src/costs/report.ts), the client's admin sees the cost with the markup on the «Витрати» page
  embedded: { provider: string | null; photos: number; texts: number } | null;
  error: string | null;
}

// The parts of sync_run.counts the card reads: a whole import's counts hold its plan and examples
export interface CardRunRow {
  id: number;
  kind: string;
  status: RunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  planModels: unknown;
  deactivated: unknown;
  discountPercent: unknown;
  provider: string | null;
  photosEmbedded: unknown;
  textsEmbedded: unknown;
  error: string | null;
}

const number = (value: unknown): number | null => typeof value === "number" && Number.isFinite(value) ? value : null;

// An amount in dollars: a run that reached its limit says what it spent at list prices (src/embeddings/batch.ts,
// BudgetReached), which stay on the server (owner's decision 2026-12-01); the rows written before it too
const USD_AMOUNT = /\$\d+(?:\.\d+)?/g;

// Its start on one line, with no amounts in dollars: a driver's message comes over several
export function errorStart(error: string | null): string | null {
  const text = error?.replace(/\s+/g, " ").replace(USD_AMOUNT, "$…").trim();
  if (!text) return null;
  return text.length > ERROR_CHARS ? `${text.slice(0, ERROR_CHARS - 1)}…` : text;
}

export function runView(row: CardRunRow): RunView {
  const isImport = row.kind !== "embed";
  return {
    id: row.id,
    kind: isImport ? "catalog" : "embed",
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    models: isImport && row.status === "succeeded"
      ? modelChanges({ plan: { models: row.planModels }, deactivated: row.deactivated }) : null,
    discountPercent: isImport ? number(row.discountPercent) : null,
    embedded: isImport ? null : {
      provider: row.provider, photos: number(row.photosEmbedded) ?? 0, texts: number(row.textsEmbedded) ?? 0,
    },
    error: errorStart(row.error),
  };
}

export interface CardRuns {
  runs: RunView[];
  // The discount of the last import that wrote (succeeded or not): the one the prices in the database were made with
  lastImportDiscount: number | null;
}

// Two reads on the index of sync_run by source and start, bounded by CARD_RUNS. The prices in the database are those of
// the last import that wrote: a catalogue not read to its end writes and still fails (src/import/run.ts), a dry run
// writes no run at all
export async function readCardRuns(db: PrismaClient, code: string): Promise<CardRuns> {
  const [rows, last] = await Promise.all([
    db.$queryRaw<CardRunRow[]>`
      SELECT r.id, r.kind, r.status, r.started_at AS "startedAt", r.finished_at AS "finishedAt",
        r.counts->'plan'->'models' AS "planModels", r.counts->'deactivated' AS deactivated,
        r.counts->'discountPercent' AS "discountPercent", r.counts->>'provider' AS provider,
        r.counts->'photos'->'embedded' AS "photosEmbedded", r.counts->'texts'->'embedded' AS "textsEmbedded", r.error
      FROM sync_run r JOIN source s ON s.id = r.source_id
      WHERE s.code = ${code} AND r.kind IN ('catalog', 'embed')
      ORDER BY r.started_at DESC, r.id DESC LIMIT ${CARD_RUNS}`,
    db.$queryRaw<{ discountPercent: unknown }[]>`
      SELECT r.counts->'discountPercent' AS "discountPercent"
      FROM sync_run r JOIN source s ON s.id = r.source_id
      WHERE s.code = ${code} AND r.kind = 'catalog' AND r.counts->'written' IS NOT NULL
      ORDER BY r.started_at DESC, r.id DESC LIMIT 1`,
  ]);
  return { runs: rows.map(runView), lastImportDiscount: number(last[0]?.discountPercent) };
}
