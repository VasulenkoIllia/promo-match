// The catalogue import of each supplier in turn (docs/integrations.md, «Імпорт каталогів»): read the full catalogue,
// plan against the database, then write in batches and mark inactive what a complete catalogue no longer has.
// A dry run reads the supplier and the database and writes nothing.
import { type MatchCounts, matchProducts, matchWarning } from "../competitors/match.js";
import { type Translator, translationSpends } from "../competitors/translate.js";
import { emptyTranslationCounts, translateSnapshot, type TranslationCounts } from "../competitors/translations.js";
import { config, ConfigError } from "../config.js";
import type { RunCosts } from "../costs/ledger.js";
import { refreshSearchRanks } from "../embeddings/store.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { scrub } from "../suppliers/secrets.js";
import type { CatalogSnapshot, FetchContext, SupplierAdapter } from "../suppliers/types.js";
import { ImportStopped } from "./errors.js";
import { finishRun, findSource, releaseLease, renewLease, startRun, takeLease, upsertSource } from "./lock.js";
import { changedRaw, emptyState, planImport, readState, readTotals } from "./plan.js";
import { planLines, snapshotLines, totalLines, writtenLines } from "./report.js";
import { type ImportRows, massDeactivation, rowsOf } from "./rows.js";
import { deactivateMissing, writeRows, type WrittenCounts } from "./write.js";

export interface ImportOptions {
  adapters: SupplierAdapter[];
  isDryRun: boolean;
  allowMassDeactivation: boolean;
  context: FetchContext;
  // The competitors' German texts in English (src/competitors/translate.ts); none: the cache only, offReason says why
  translator?: Translator;
  translatorOffReason?: string;
  // The owner's markup the ledger writes the paid translations with (src/costs/markup.ts)
  aiCostMarkup: number;
}

// A run's counts, the translations among them once a competitor's texts were translated
type RunCounts = Record<string, unknown> & { translations?: TranslationCounts; warnings?: string[] };

// The paid translations of a run for the ledger of AI costs, written as the run closes (src/import/lock.ts)
function runCosts(counts: RunCounts, markup: number): RunCosts {
  return { spends: counts.translations ? translationSpends(counts.translations) : [], markup };
}

// The database the import (or the embeddings worker) is about to write, by name; with POSTGRES_DB set it must be that
// one
export async function checkDatabase(db: PrismaClient, log: (line: string) => void): Promise<void> {
  const [row] = await db.$queryRaw<{ name: string }[]>`SELECT current_database() AS name`;
  const name = row?.name ?? "?";
  log(`database: ${name}`);
  const expected = config.postgresDb;
  if (expected && expected !== name) {
    throw new ImportStopped(`DATABASE_URL points at "${name}", POSTGRES_DB says "${expected}": stopped before any write`);
  }
}

// A competitor's texts in English beside the German (src/competitors/translations.ts), before its rows are made: the
// facts the rows read (volume, materials, sizes) come from the English texts, as a supplier's do
async function translated(db: PrismaClient, adapter: SupplierAdapter, snapshot: CatalogSnapshot, options: ImportOptions,
  counts: RunCounts, renewLease?: () => Promise<void>): Promise<CatalogSnapshot> {
  if (adapter.source.kind !== "competitor") return snapshot;
  const { log, signal } = options.context;
  // On the run before the first paid call: a run stopped halfway (SIGTERM) still writes what it paid to the ledger
  const translations = emptyTranslationCounts();
  counts.translations = translations;
  const result = await translateSnapshot(db, adapter.source.code, snapshot, {
    translator: options.isDryRun ? undefined : options.translator, offReason: options.translatorOffReason ?? "no translator",
    isDryRun: options.isDryRun, log, signal, beforeCall: renewLease,
  }, translations);
  return result.snapshot;
}

interface CatalogRows {
  rows: ImportRows;
  isComplete: boolean;
}

// Apart from readAndPlan, so the models read end with it: of a feed of 243 MB they hold some 150 MB of the heap, which
// the database's state and the writes need (measured 2026-12-28, the worker's heap ends at about 1 GB)
async function readRows(db: PrismaClient, adapter: SupplierAdapter, options: ImportOptions, counts: RunCounts,
  renewLease?: () => Promise<void>): Promise<CatalogRows> {
  const { log } = options.context;
  const code = adapter.source.code;
  const read = await adapter.fetchCatalog(options.context);
  for (const line of snapshotLines(code, read)) log(line);
  const { fetched, checks, examples, warnings, isComplete } = read;
  Object.assign(counts, { fetched, checks, examples, warnings, isComplete });
  return { rows: rowsOf(await translated(db, adapter, read, options, counts, renewLease)), isComplete };
}

// The rows to write, of the raw records only those that changed. counts: the run's, given what was read and planned
// before the guard can stop it, so a stopped run keeps its checks. renewLease: the import's, while a competitor's texts
// are translated
async function readAndPlan(db: PrismaClient, adapter: SupplierAdapter, sourceId: number | null, options: ImportOptions,
  counts: RunCounts = {}, renewLease?: () => Promise<void>): Promise<CatalogRows> {
  const { log } = options.context;
  const code = adapter.source.code;
  // The run keeps the percent its prices were made with: the supplier's card shows it beside the setting
  if (adapter.discountPercent !== undefined) {
    log(`${code}: our discount ${adapter.discountPercent}% off the supplier's price`);
    counts.discountPercent = adapter.discountPercent;
  }
  const { rows, isComplete } = await readRows(db, adapter, options, counts, renewLease);
  const state = sourceId === null ? emptyState() : await readState(db, sourceId);
  const plan = planImport(state, rows);
  counts.plan = plan;
  for (const line of planLines(code, plan)) log(line);
  // An incomplete snapshot marks nothing inactive, so its missing rows are no danger
  const refusal = isComplete ? massDeactivation(plan) : undefined;
  if (refusal) {
    if (!options.allowMassDeactivation) throw new ImportStopped(`${code}: ${refusal}`);
    log(`${code}: let through by --allow-mass-deactivation: ${refusal}`);
    counts.massDeactivationAllowed = refusal;
  }
  return { rows: { ...rows, raw: changedRaw(state, rows) }, isComplete };
}

// A competitor's products paired with our suppliers' models by code, EAN or a person's word (src/competitors/match.ts). The
// catalogue is written by then, which a failure here says, so nobody takes the import itself for failed.
async function matchCompetitor(db: PrismaClient, sourceId: number, log: (line: string) => void, code: string):
  Promise<MatchCounts & { warning?: string }> {
  const matches = await matchProducts(db, sourceId).catch((error: unknown) => {
    throw new Error(`${code}: catalogue written, matching failed: ${error instanceof Error ? error.message : String(error)}`);
  });
  const { pairs } = matches;
  log(`${code}: ${matches.matched} products matched, ${matches.named} name our suppliers; pairs by code ${pairs.byCode},`
    + ` by EAN ${pairs.byEan}, by hand alone ${matches.manual} (${matches.added} added, ${matches.removed} removed)`);
  const warning = matchWarning(matches);
  if (warning) log(`${code}: warning: ${warning}`);
  return warning ? { ...matches, warning } : matches;
}

async function importSource(db: PrismaClient, adapter: SupplierAdapter, options: ImportOptions): Promise<void> {
  const { log, signal, secrets } = options.context;
  const code = adapter.source.code;
  if (options.isDryRun) {
    await readAndPlan(db, adapter, await findSource(db, code), options);
    log(`${code}: dry run, nothing written`);
    return;
  }
  const sourceId = await upsertSource(db, adapter.source);
  const runId = await startRun(db, sourceId);
  const counts: RunCounts = {};
  try {
    const holder = await takeLease(db, sourceId, runId);
    if (holder) throw new ImportStopped(`${code}: ${holder}`);
    const { rows, isComplete } = await readAndPlan(db, adapter, sourceId, options, counts,
      () => renewLease(db, sourceId, runId));
    // Renewed now: reading a catalogue can take minutes
    await renewLease(db, sourceId, runId);
    const written: WrittenCounts = {};
    counts.written = written;
    await writeRows(db, sourceId, runId, rows, signal, written);
    signal.throwIfAborted();
    const deactivated = isComplete ? await deactivateMissing(db, sourceId, runId) : undefined;
    await refreshSearchRanks(db, sourceId);
    const totals = await readTotals(db, sourceId);
    for (const line of [...writtenLines(code, written, deactivated), ...totalLines(code, totals)]) log(line);
    Object.assign(counts, { deactivated, totals });
    if (adapter.source.kind === "competitor") counts.matches = await matchCompetitor(db, sourceId, log, code);
    // Written, but a catalogue not read to its end is a failed run: what it no longer has stays active until a
    // complete read, and the exit code says so to whoever runs it
    if (!isComplete) {
      const { warnings } = counts;
      throw new ImportStopped(`${code}: the catalogue was not read to its end, nothing marked inactive`
        + ` (${warnings?.join("; ") || "see the read lines"})`);
    }
    await finishRun(db, runId, counts, undefined, { ...runCosts(counts, options.aiCostMarkup), log });
    log(`${code}: done, sync_run ${runId}`);
  } catch (error) {
    const message = scrub(error instanceof Error ? error.message : String(error), secrets);
    // The import's own error is the one to report; a log row that could not be closed is said beside it
    await finishRun(db, runId, counts, message, { ...runCosts(counts, options.aiCostMarkup), log }).catch((closeError: unknown) =>
      log(`${code}: sync_run ${runId} not closed: ${scrub(String(closeError), secrets)}`));
    throw error;
  } finally {
    await releaseLease(db, sourceId, runId).catch((releaseError: unknown) =>
      log(`${code}: lease of sync_run ${runId} not released, it runs out by itself: ${scrub(String(releaseError), secrets)}`));
  }
}

export function describeError(error: unknown, signal: AbortSignal): string {
  if (!(error instanceof Error)) return String(error);
  // A stop, a guard and a setting missing (a competitor's, read when its run starts) say all in their message; an
  // unexpected error needs its stack
  return error instanceof ImportStopped || error instanceof ConfigError || signal.aborted ? error.message
    : error.stack ?? error.message;
}

// Every supplier is tried even when one fails; false when any failed or the run was stopped. A stop (SIGTERM) ends
// the run before the next supplier.
export async function runImport(db: PrismaClient, options: ImportOptions): Promise<boolean> {
  const { log, signal, secrets } = options.context;
  await checkDatabase(db, log);
  let isOk = true;
  for (const adapter of options.adapters) {
    if (signal.aborted) return false;
    try {
      await importSource(db, adapter, options);
    } catch (error) {
      isOk = false;
      log(`FAIL ${adapter.source.code}: ${scrub(describeError(error, signal), secrets)}`);
    }
  }
  return isOk && !signal.aborted;
}
