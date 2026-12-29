// One-off jobs of the same image, picked by WORKER (src/main.ts). WORKER=import runs the catalogue import:
//   pnpm run import:catalog [--dry-run] [--only axpol|midocean|inspirion|bluecollection|makito|macma|easygifts|anda|pfconcept|stricker|competitor-a|...|competitor-g] [--probe] [--allow-mass-deactivation]
// --dry-run reads the suppliers and the database and writes nothing; --probe only sends the small reads that find
// the APIs' limits. Supplier APIs are read only. Without --only the run reads the suppliers whose settings on the card
// say so for this day and hour (src/suppliers/settings.ts, nightlyPlan), then, from the night run's hour on, the
// competitors whose nightly import is on (src/competitors/settings.ts) from the collection service while SCRAPER_API_URL
// is set (src/competitors/adapter.ts); with none of them due it exits with NOTHING_DUE_EXIT_CODE. --only reads that one,
// paused or not. A job stopped by its configuration
// (ConfigError: a variable missing or wrong) exits with CONFIG_ERROR_EXIT_CODE.
// WORKER=embed makes the vectors of photos and texts and the photos' reduced copies in PHOTO_STORE_DIR
// (docs/integrations.md, «Ембедінги каталогу», «Сховище зменшених фото»):
//   pnpm run embed:catalog [--dry-run] [--only axpol|...|anda|competitor-a|...|competitor-g] [--limit <n>] [--retry-failed]
// --dry-run prints counts and the cost at list prices and calls no provider; --limit caps photos and texts per source.
// Without --only: every supplier, then every competitor the database has whose nightly vectors are on.
// WORKER=competitor-settings shows and sets how the competitors are read (src/competitors/settings-command.ts):
//   pnpm run competitors:settings list | from-env [--dry-run] | set <competitor> [--source <s>] [--photo-hosts <h>] [--name <n>]
// WORKER=categories writes the shared category list and the sources' mappings from git to the database
// (docs/integrations.md, «Спільні категорії»): pnpm run categories:sync [--dry-run] [--allow-mass-removal]
// WORKER=competitor-categories puts the competitors' models in the shared categories, by the supplier's model they are
// paired with or by their nearest suppliers' models (src/competitors/categories.ts):
//   pnpm run categories:competitors [--dry-run] [--only competitor-a|...|competitor-g] [--allow-mass-removal]
// --dry-run also measures the nearest vote on the models the code settles.
// WORKER=competitor-photo-match measures, after the photo vectors, how often nearly the same photo names the supplier's
// model a competitor's product is paired with (src/competitors/photo-match.ts); writes nothing:
//   pnpm run match:photos [--only competitor-a|...|competitor-g]
// WORKER=users manages the users (src/auth/users.ts): pnpm run users add <login> [--role admin]
// WORKER=costs-report prints the owner's report of AI costs at list prices and with the markup, reads only
// (src/costs/report.ts): pnpm run costs:report [--from YYYY-MM-DD] [--to YYYY-MM-DD]
// WORKER=costs-payments enters and removes the client's payments for the AI costs (src/costs/payments.ts):
//   pnpm run costs:payments add <usd> --on YYYY-MM-DD [--again] | remove <id> | list
import { parseArgs } from "node:util";
import { runUsers } from "./auth/users.js";
import { config, ConfigError } from "./config.js";
import { createPrisma, databasePassword } from "./db.js";
import type { PrismaClient } from "./generated/prisma/client.js";
import { runCategorySync } from "./categories/sync.js";
import { competitorAdapter, nightlyCompetitors } from "./competitors/adapter.js";
import { runCompetitorCategories } from "./competitors/categories.js";
import { runPhotoMatch } from "./competitors/photo-match.js";
import { type CompetitorSettingsMap, nightlyEmbedCompetitors, readCompetitorSettings, settingsOf } from "./competitors/settings.js";
import { runCompetitorSettings } from "./competitors/settings-command.js";
import { COMPETITOR_CODES, type CompetitorCode, isCompetitorCode } from "./competitors/supplier-codes.js";
import { translatorFromEnv } from "./competitors/translate.js";
import { aiCostMarkup } from "./costs/markup.js";
import { runCostsPayments } from "./costs/payments.js";
import { runCostsReport } from "./costs/report.js";
import { Budget } from "./embeddings/batch.js";
import { budgetFromEnv, PROVIDER_CODES, providerCodeFromEnv, providerFromEnv } from "./embeddings/provider.js";
import { runEmbeddings } from "./embeddings/run.js";
import { ImportStopped } from "./import/errors.js";
import { checkDatabase, runImport } from "./import/run.js";
import { adapterFor, isSupplierCode, SUPPLIER_CODES, type SupplierCode } from "./suppliers/registry.js";
import { scrub } from "./suppliers/secrets.js";
import {
  clockIn, DEFAULT_IMPORT_HOUR, importedToday, ISO_WEEKDAYS, nightlyPlan, readLatestImports, readSchedules,
  SCHEDULE_TIME_ZONE, type SourceSchedule,
} from "./suppliers/settings.js";
import type { FetchContext, SupplierAdapter } from "./suppliers/types.js";

// After a stop signal the job finishes its statement and exits; this long at most
const FORCED_EXIT_MS = 30_000;
// Read by deploy/nightly.sh, which runs the import every hour (sysexits.h, beside Node's own codes 1 to 14):
// - the import's exit for an hour with no source due, then without the embeddings and the categories. Not a failure;
//   a dry run says its plan and exits 0. EX_TEMPFAIL
const NOTHING_DUE_EXIT_CODE = 75;
// - a job stopped by its configuration before it read anything: the hour's embeddings are left out too, or a variable
//   missing from .env would make paid runs every hour, as no import run is written to count the day as done. EX_CONFIG
const CONFIG_ERROR_EXIT_CODE = 78;
// Every competitor at the same hour, each with a switch of its own (decision 2026-12-29): every day from the night run's
// hour on, by the suppliers' rule
const COMPETITOR_SCHEDULE: SourceSchedule = {
  isPaused: false, weekdays: [...ISO_WEEKDAYS], importHour: DEFAULT_IMPORT_HOUR, discountPercent: null,
};

function parseOptions(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      "dry-run": { type: "boolean", default: false },
      only: { type: "string" },
      probe: { type: "boolean", default: false },
      "allow-mass-deactivation": { type: "boolean", default: false },
    },
    strict: true,
  });
  const { only } = values;
  if (only !== undefined && !isSupplierCode(only) && !isCompetitorCode(only)) {
    throw new ConfigError(`--only must be one of ${[...SUPPLIER_CODES, ...COMPETITOR_CODES].join(", ")}, got "${only}"`);
  }
  return { ...values, only };
}

// --only reads that source whatever its card says of the night: a supplier, or a competitor through the collection service
async function onlyAdapter(db: PrismaClient, code: SupplierCode | CompetitorCode, schedules: ReadonlyMap<string, SourceSchedule>):
  Promise<SupplierAdapter> {
  return isCompetitorCode(code) ? competitorAdapter(code, settingsOf(code, await readCompetitorSettings(db)))
    : adapterFor(code, schedules.get(code));
}

// The sources of a run without --only, suppliers then competitors, with a line on those it leaves out and why. A probe
// (a null clock) checks every supplier we read and every competitor, whatever the day and hour.
async function scheduledAdapters(db: PrismaClient, schedules: ReadonlyMap<string, SourceSchedule>, isProbe: boolean,
  log: (line: string) => void): Promise<SupplierAdapter[]> {
  const now = clockIn(new Date());
  const imported = importedToday(await readLatestImports(db), now);
  const clock = isProbe ? null : now;
  const suppliers = nightlyPlan(SUPPLIER_CODES, schedules, clock, imported);
  const competitors = nightlyPlan(COMPETITOR_CODES, new Map(COMPETITOR_CODES.map((code) => [code, COMPETITOR_SCHEDULE])),
    clock, imported);
  const due = [...suppliers.due, ...competitors.due];
  const skipped = [...suppliers.skipped, ...competitors.skipped].map(({ code, reason }) => `${code} (${reason})`).join(", ");
  const at = clock ? `day ${clock.weekday}, hour ${clock.hour}` : "any day and hour";
  log(`schedule: ${at} in ${SCHEDULE_TIME_ZONE}, due ${due.join(", ") || "none"}${skipped ? `; left out ${skipped}` : ""}`);
  // A competitor turned off stays due all day: the lines on it once a day, at the night run's hour
  const competitorLog = clock === null || clock.hour === DEFAULT_IMPORT_HOUR ? log : () => undefined;
  return [
    ...suppliers.due.filter(isSupplierCode).map((code) => adapterFor(code, schedules.get(code))),
    ...nightlyCompetitors(await readCompetitorSettings(db), competitorLog, (code) => competitors.due.includes(code)),
  ];
}

// The first SIGTERM or Ctrl+C stops the job between requests and batches; a second one, or a stop that takes too
// long, exits at once
function stopOnSignal(controller: AbortController, log: (line: string) => void): void {
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.on(signal, () => {
      if (controller.signal.aborted) process.exit(1);
      log(`${signal}: stopping`);
      controller.abort(new ImportStopped(`stopped by ${signal}`));
      setTimeout(() => process.exit(1), FORCED_EXIT_MS).unref();
    });
  }
}

function isConfigError(error: unknown): boolean {
  // parseArgs marks its own errors (unknown option, missing value) with ERR_PARSE_ARGS_* codes
  const isArgsError = error instanceof Error && "code" in error && typeof error.code === "string"
    && error.code.startsWith("ERR_PARSE_ARGS");
  return error instanceof ConfigError || error instanceof ImportStopped || isArgsError;
}

function parseEmbedOptions(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      "dry-run": { type: "boolean", default: false },
      only: { type: "string" },
      limit: { type: "string" },
      "retry-failed": { type: "boolean", default: false },
    },
    strict: true,
  });
  const { only, limit } = values;
  if (only !== undefined && !isSupplierCode(only) && !isCompetitorCode(only)) {
    throw new ConfigError(`--only must be one of ${[...SUPPLIER_CODES, ...COMPETITOR_CODES].join(", ")}, got "${only}"`);
  }
  const limitCount = limit === undefined ? undefined : Number(limit);
  if (limitCount !== undefined && (!Number.isInteger(limitCount) || limitCount <= 0)) {
    throw new ConfigError(`--limit must be a positive integer, got "${limit}"`);
  }
  return { ...values, limit: limitCount, only };
}

// The sources of an embeddings run: the one --only names, or every supplier and then the competitors the database has
// whose nightly vectors are on
async function embedCodes(db: PrismaClient, only: string | undefined, competitors: CompetitorSettingsMap,
  log: (line: string) => void): Promise<string[]> {
  if (only !== undefined) return [only];
  const rows = await db.$queryRaw<{ code: string }[]>`SELECT code FROM source WHERE kind = 'competitor' ORDER BY code`;
  return [...SUPPLIER_CODES, ...nightlyEmbedCompetitors(rows.map((row) => row.code), competitors, log)];
}

// A driver error may quote the connection string, so its password joins the secrets
function openDatabase(context: FetchContext): PrismaClient {
  const password = databasePassword(config.databaseUrl);
  if (password) context.secrets.push(password);
  return createPrisma(config.databaseUrl, (error) => context.log(`database pool error: ${error.message}`));
}

// A run needs EMBED_PROVIDER, its key and EMBED_BUDGET_USD; a dry run needs none and prices every provider when
// EMBED_PROVIDER is not set
async function runEmbedJob(argv: string[], context: FetchContext): Promise<number> {
  const options = parseEmbedOptions(argv);
  const isDryRun = options["dry-run"];
  const code = providerCodeFromEnv();
  if (!isDryRun && !code) throw new ConfigError("EMBED_PROVIDER is not set (see .env.example)");
  const providers = (code ? [code] : [...PROVIDER_CODES]).map((each) => {
    const { provider, apiKey } = providerFromEnv(each, isDryRun);
    if (apiKey) context.secrets.push(apiKey);
    return provider;
  });
  const budget = isDryRun ? undefined : new Budget(budgetFromEnv());
  const markup = aiCostMarkup();
  const db = openDatabase(context);
  try {
    const competitors = await readCompetitorSettings(db);
    const isOk = await runEmbeddings(db, {
      codes: await embedCodes(db, options.only, competitors, context.log), competitors, isDryRun, limit: options.limit,
      isRetryFailed: options["retry-failed"], providers, budget, context, storeDir: config.photoStoreDir, aiCostMarkup: markup,
    });
    return isOk ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
}

// A probe of one supplier needs no database: its reads take no discount. A competitor's source is a setting there
async function runImportJob(argv: string[], context: FetchContext): Promise<number> {
  const options = parseOptions(argv);
  if (options.probe && options.only && isSupplierCode(options.only)) {
    await adapterFor(options.only).probe(context);
    return 0;
  }
  const markup = aiCostMarkup();
  const db = openDatabase(context);
  try {
    const schedules = await readSchedules(db);
    // Competitors after the suppliers of the run: their matching pairs them with the suppliers' models just
    // written (a supplier of a later hour gets its new models paired at the competitors' next import)
    const adapters = options.only ? [await onlyAdapter(db, options.only, schedules)]
      : await scheduledAdapters(db, schedules, options.probe, context.log);
    if (options.probe) {
      for (const adapter of adapters) await adapter.probe(context);
      return 0;
    }
    if (!adapters.length && !options["dry-run"]) {
      // A run that reads nothing still says which database it would write, and stops at the wrong one
      await checkDatabase(db, context.log);
      return NOTHING_DUE_EXIT_CODE;
    }
    // A competitor's German texts are translated at its import; a run of suppliers alone needs no Anthropic key
    const translation = !options["dry-run"] && adapters.some((adapter) => adapter.source.kind === "competitor")
      ? translatorFromEnv(context.secrets) : { translator: undefined, offReason: "" };
    const isOk = await runImport(db, {
      adapters, isDryRun: options["dry-run"], allowMassDeactivation: options["allow-mass-deactivation"], context,
      translator: translation.translator, translatorOffReason: translation.offReason, aiCostMarkup: markup,
    });
    return isOk ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
}

async function runCategoriesJob(argv: string[], context: FetchContext): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      "dry-run": { type: "boolean", default: false },
      "allow-mass-removal": { type: "boolean", default: false },
    },
    strict: true,
  });
  const db = openDatabase(context);
  try {
    await runCategorySync(db, {
      isDryRun: values["dry-run"], allowMassRemoval: values["allow-mass-removal"], signal: context.signal, log: context.log,
    });
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function runCompetitorCategoriesJob(argv: string[], context: FetchContext): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      "dry-run": { type: "boolean", default: false },
      only: { type: "string" },
      "allow-mass-removal": { type: "boolean", default: false },
    },
    strict: true,
  });
  const { only } = values;
  if (only !== undefined && !isCompetitorCode(only)) {
    throw new ConfigError(`--only must be one of ${COMPETITOR_CODES.join(", ")}, got "${only}"`);
  }
  const db = openDatabase(context);
  try {
    const isOk = await runCompetitorCategories(db, {
      codes: only === undefined ? [...COMPETITOR_CODES] : [only], isDryRun: values["dry-run"],
      allowMassRemoval: values["allow-mass-removal"], signal: context.signal, log: context.log,
    });
    return isOk ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
}

async function runUsersJob(argv: string[], context: FetchContext): Promise<number> {
  const db = openDatabase(context);
  try {
    await runUsers(db, argv, context.log);
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function runCompetitorSettingsJob(argv: string[], context: FetchContext): Promise<number> {
  const db = openDatabase(context);
  try {
    await runCompetitorSettings(db, argv, context.log);
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function runCostsReportJob(argv: string[], context: FetchContext): Promise<number> {
  const db = openDatabase(context);
  try {
    await runCostsReport(db, argv, context.log);
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function runCostsPaymentsJob(argv: string[], context: FetchContext): Promise<number> {
  const db = openDatabase(context);
  try {
    await runCostsPayments(db, argv, context.log);
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function runPhotoMatchJob(argv: string[], context: FetchContext): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { only: { type: "string" } }, strict: true });
  const { only } = values;
  if (only !== undefined && !isCompetitorCode(only)) {
    throw new ConfigError(`--only must be one of ${COMPETITOR_CODES.join(", ")}, got "${only}"`);
  }
  const db = openDatabase(context);
  try {
    const isOk = await runPhotoMatch(db, { codes: only === undefined ? [...COMPETITOR_CODES] : [only], signal: context.signal, log: context.log });
    return isOk ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
}

const JOBS: Record<string, (argv: string[], context: FetchContext) => Promise<number>> = {
  import: runImportJob, embed: runEmbedJob, categories: runCategoriesJob, users: runUsersJob,
  "competitor-categories": runCompetitorCategoriesJob,
  "competitor-photo-match": runPhotoMatchJob,
  "competitor-settings": runCompetitorSettingsJob,
  "costs-report": runCostsReportJob,
  "costs-payments": runCostsPaymentsJob,
};

export async function runWorker(name: string, argv: string[]): Promise<number> {
  const secrets: string[] = [];
  const log = (line: string) => console.log(scrub(line, secrets));
  const controller = new AbortController();
  stopOnSignal(controller, log);
  try {
    // Own keys only: an inherited name such as "constructor" is no job
    const job = Object.hasOwn(JOBS, name) ? JOBS[name] : undefined;
    if (!job) throw new ConfigError(`WORKER must be one of ${Object.keys(JOBS).join(", ")}, got "${name}"`);
    const context = { signal: controller.signal, log, secrets };
    return await job(argv, context);
  } catch (error) {
    const text = error instanceof Error ? (isConfigError(error) ? error.message : error.stack ?? error.message) : String(error);
    console.error(scrub(text, secrets));
    return error instanceof ConfigError ? CONFIG_ERROR_EXIT_CODE : 1;
  }
}
