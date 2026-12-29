// WORKER=competitor-settings: what the server alone sets of a competitor (docs/deployment.md, «Конкуренти на проді»,
// decision 2026-12-29); the admin's switches are on the screen (src/competitors/settings-service.ts).
//   pnpm run competitors:settings list
//   pnpm run competitors:settings from-env [--dry-run]
//   pnpm run competitors:settings set <competitor> [--source <s>] [--photo-hosts <h>[,<h>]] [--name <n>]
// from-env carries over what COMPETITOR_<X>_* say of each competitor the database has no settings of, all of them or
// none: what was off stays off, a competitor set up already is left alone, a value that does not parse stops it before a
// write. set makes a new competitor with both its paid switches off, and changes only what it names of one set up; `none`
// empties a source or the photo hosts. Another source turns both switches off: another site's texts and photos would be
// paid for before anybody looked at them.
import { parseArgs } from "node:util";
import { ConfigError } from "../config.js";
import type { PrismaClient } from "../generated/prisma/client.js";
import { checkDatabase } from "../import/run.js";
import { parsePhotoPlaces } from "./photos.js";
import { SOURCE_NAME } from "./scraper-api.js";
import { CompetitorInputError, competitorName } from "./settings-service.js";
import {
  type CompetitorSettings, type CompetitorSettingsMap, envName, readCompetitorSettings, settingsOf,
} from "./settings.js";
import { COMPETITOR_CODES, type CompetitorCode, isCompetitorCode } from "./supplier-codes.js";

// Instead of a value of set: empty it
const NONE = "none";
const USAGE = "usage: list | from-env [--dry-run] | set <competitor> [--source <s>] [--photo-hosts <h>[,<h>]] [--name <n>]";

type Log = (line: string) => void;

interface SetValues {
  serviceSource?: string | null;
  photoHosts?: string | null;
  name?: string;
}

export type SettingsCommand =
  | { kind: "list" }
  | { kind: "from-env"; isDryRun: boolean }
  | { kind: "set"; code: CompetitorCode; values: SetValues };

function soundSource(code: CompetitorCode, source: string): string {
  if (!SOURCE_NAME.test(source)) throw new ConfigError(`${code}: "${source}" is no source name of the collection service`);
  return source;
}

// As they are kept: without spaces, a host of pictures only without its slash
function soundPhotoHosts(code: CompetitorCode, value: string): string {
  return parsePhotoPlaces(value, code).map(({ host, pathPrefix }) => (pathPrefix === "/" ? host : `${host}${pathPrefix}`)).join(",");
}

function soundName(code: CompetitorCode, value: string): string {
  try {
    return competitorName(value);
  } catch (error) {
    throw error instanceof CompetitorInputError ? new ConfigError(`${code}: ${error.message}`) : error;
  }
}

export function settingsCommand(argv: string[]): SettingsCommand {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv, allowPositionals: true, strict: true,
      options: {
        "dry-run": { type: "boolean" }, source: { type: "string" }, "photo-hosts": { type: "string" }, name: { type: "string" },
      },
    });
  } catch (error) {
    throw new ConfigError(`${error instanceof Error ? error.message : String(error)}; ${USAGE}`);
  }
  const { values: { "dry-run": isDryRun, source, "photo-hosts": photoHosts, name }, positionals: [command, code, ...rest] } = parsed;
  const hasValues = source !== undefined || photoHosts !== undefined || name !== undefined;
  if (command === "set" && code !== undefined && !rest.length && hasValues && isDryRun === undefined) {
    if (!isCompetitorCode(code)) throw new ConfigError(`<competitor> must be one of ${COMPETITOR_CODES.join(", ")}, got "${code}"`);
    return {
      kind: "set", code,
      values: {
        ...(source === undefined ? {} : { serviceSource: source === NONE ? null : soundSource(code, source) }),
        ...(photoHosts === undefined ? {} : { photoHosts: photoHosts === NONE ? null : soundPhotoHosts(code, photoHosts) }),
        ...(name === undefined ? {} : { name: soundName(code, name) }),
      },
    };
  }
  if (code !== undefined || hasValues) throw new ConfigError(USAGE);
  if (command === "list" && isDryRun === undefined) return { kind: "list" };
  if (command === "from-env") return { kind: "from-env", isDryRun: isDryRun === true };
  throw new ConfigError(USAGE);
}

const isAnySet = ({ serviceSource, photoHosts, isNightlyEmbedOn }: CompetitorSettings): boolean =>
  serviceSource !== null || photoHosts !== null || isNightlyEmbedOn;

export interface CarriedOver {
  code: CompetitorCode;
  // null: the env does not say, the name the database has stays
  name: string | null;
  settings: Omit<CompetitorSettings, "isInDatabase">;
}

// Two competitors of one source would be translated twice; the database refuses them as well
function refuseTwin(code: CompetitorCode, serviceSource: string | null | undefined, settings: CompetitorSettingsMap): void {
  if (!serviceSource) return;
  const twin = COMPETITOR_CODES.find((each) => each !== code && settingsOf(each, settings).serviceSource === serviceSource);
  if (twin) throw new ConfigError(`${code}: the source ${serviceSource} is ${twin}'s`);
}

// The rows from-env writes; settings: as the jobs read them now, so a competitor without a row has the env's
export function carriedOver(settings: CompetitorSettingsMap, env: NodeJS.ProcessEnv = process.env): CarriedOver[] {
  return COMPETITOR_CODES.flatMap((code) => {
    const { isInDatabase, serviceSource, photoHosts, ...switches } = settingsOf(code, settings);
    if (isInDatabase || !isAnySet({ isInDatabase, serviceSource, photoHosts, ...switches })) return [];
    refuseTwin(code, serviceSource, settings);
    const name = envName(code, env);
    return [{
      code, name: name === null ? null : soundName(code, name),
      settings: {
        ...switches, serviceSource: serviceSource === null ? null : soundSource(code, serviceSource),
        photoHosts: photoHosts === null ? null : soundPhotoHosts(code, photoHosts),
      },
    }];
  });
}

const onOff = (isOn: boolean): string => (isOn ? "on" : "off");

function settingsLine(code: CompetitorCode, name: string | null, settings: Omit<CompetitorSettings, "isInDatabase">): string {
  return `${code}: ${name === null ? "no name" : `"${name}"`}; source ${settings.serviceSource ?? "none"}; photo hosts`
    + ` ${settings.photoHosts ?? "none"}; nightly import ${onOff(settings.isImportOn)}, nightly vectors ${onOff(settings.isNightlyEmbedOn)}`;
}

async function list(db: PrismaClient, log: Log): Promise<void> {
  const settings = await readCompetitorSettings(db);
  const names = new Map((await db.source.findMany({ where: { kind: "competitor" }, select: { code: true, name: true } }))
    .map((source) => [source.code, source.name]));
  for (const code of COMPETITOR_CODES) {
    const each = settingsOf(code, settings);
    const origin = each.isInDatabase ? "database" : isAnySet(each) ? "env, not carried over" : "not set up";
    log(`${settingsLine(code, names.get(code) ?? envName(code), each)} (${origin})`);
  }
}

async function fromEnv(db: PrismaClient, isDryRun: boolean, log: Log): Promise<void> {
  const settings = await readCompetitorSettings(db);
  const rows = carriedOver(settings);
  for (const code of COMPETITOR_CODES) {
    const row = rows.find((each) => each.code === code);
    if (row) log(settingsLine(code, row.name, row.settings));
    else log(`${code}: ${settingsOf(code, settings).isInDatabase ? "in the database already, left alone" : "nothing in the env"}`);
  }
  if (isDryRun) {
    log(`dry run, nothing written: ${rows.length} to carry over`);
    return;
  }
  // All of them or none. A row made meanwhile by another run stops it on the primary key
  await db.$transaction(async (transaction) => {
    for (const { code, name, settings: carried } of rows) {
      // Two calls, not a nested create: its second half could still be written after a timeout rolled the first one back
      const { id: sourceId } = await transaction.source.upsert({
        where: { code }, create: { code, name: name ?? code, kind: "competitor" }, update: name === null ? {} : { name }, select: { id: true },
      });
      await transaction.competitorSettings.create({ data: { sourceId, ...carried } });
    }
  });
  log(`carried over ${rows.length}`);
}

async function set(db: PrismaClient, code: CompetitorCode, { name, ...changed }: SetValues, log: Log): Promise<void> {
  const settings = await readCompetitorSettings(db);
  const before = settingsOf(code, settings);
  if (!before.isInDatabase && isAnySet(before)) {
    throw new ConfigError(`${code} is still read from the env: carry it over first (from-env)`);
  }
  const { serviceSource } = changed;
  refuseTwin(code, serviceSource, settings);
  const isOtherSource = before.isInDatabase && serviceSource !== undefined && serviceSource !== before.serviceSource;
  const update = { ...changed, ...(isOtherSource ? { isImportOn: false, isNightlyEmbedOn: false } : {}) };
  // Who last saved it on the screen stays: this is the server's part
  const saved = await db.source.upsert({
    where: { code },
    create: { code, name: name ?? envName(code) ?? code, kind: "competitor", competitor: { create: changed } },
    update: { ...(name === undefined ? {} : { name }), competitor: { upsert: { create: changed, update } } },
    select: { name: true },
  });
  if (isOtherSource && (before.isImportOn || before.isNightlyEmbedOn)) {
    log(`${code}: another source, so its nightly import and vectors are turned off: turn them on again on the screen`);
  }
  log(`${settingsLine(code, saved.name, settingsOf(code, await readCompetitorSettings(db)))} (saved)`);
}

export async function runCompetitorSettings(db: PrismaClient, argv: string[], log: Log): Promise<void> {
  const command = settingsCommand(argv);
  await checkDatabase(db, log);
  if (command.kind === "list") await list(db, log);
  else if (command.kind === "from-env") await fromEnv(db, command.isDryRun, log);
  else await set(db, command.code, command.values, log);
}
