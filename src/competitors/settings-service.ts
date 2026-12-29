// The competitors on «Постачальники» (docs/integrations.md, «Конкуренти», decision 2026-12-29): the admin changes what a
// competitor is called, its nightly import and its nightly vectors; its source in the collection service and its photo
// hosts are shown only, WORKER=competitor-settings sets them (src/competitors/settings-command.ts). A wrong source would
// have another site's texts translated for money before the import's guards see it. A competitor still read from the
// server's env has no row yet: it is shown as it is read and cannot be saved.
import type { PrismaClient } from "../generated/prisma/client.js";
import { type CompetitorSettings, envName, envSettings, SETTINGS_FIELDS } from "./settings.js";
import { COMPETITOR_CODES, type CompetitorCode, isCompetitorCode } from "./supplier-codes.js";

export const MAX_NAME_CHARS = 80;

export interface CompetitorCard {
  code: CompetitorCode;
  name: string;
  // false: no row in the database, the values below are the env's and only the server changes them
  isSetUp: boolean;
  // Whether it has a source in the collection service: without one there is nothing to import
  hasSource: boolean;
  // What only the server sets; the API gives a manager null (src/competitors/settings-routes.ts)
  server: { serviceSource: string | null; photoHosts: string[] } | null;
  isImportOn: boolean;
  isNightlyEmbedOn: boolean;
  // ISO time and the login of the last save from the screen; null: never
  updatedAt: string | null;
  updatedBy: string | null;
}

// What one run may cost the client at most, in USD with the owner's markup, as «Витрати» counts it: the list price never
// reaches the screen (decision 2026-12-01, src/costs/markup.ts). The screen says it before a switch is turned on
export interface RunLimits {
  // The translations of all the competitors of an import; null: not set, nothing is translated for money
  translateUsd: number | null;
  // The vectors of all the sources of an embeddings run; null: not set, none are made
  embedUsd: number | null;
}

export interface Switches {
  isImportOn: boolean;
  isNightlyEmbedOn: boolean;
}

export interface CompetitorInput extends Switches {
  name: string;
  // What the admin decided by. A page left open must not turn back on, for money and with no question asked, what
  // another admin or the server turned off since, nor pay for a source it did not show
  seen: Switches & { name: string; serviceSource: string | null };
}

export class CompetitorInputError extends Error {}

// The switches, the source or the name to be changed are no longer as the admin saw them
export class CompetitorConflictError extends Error {}

export interface CompetitorSettingsService {
  // Costs are the admin's to see (src/costs/routes.ts)
  limits: RunLimits;
  // Every competitor the code knows, those never imported among them
  list(): Promise<CompetitorCard[]>;
  // null: no such competitor, or one not set up yet
  save(code: string, input: CompetitorInput, userId: number): Promise<CompetitorCard | null>;
}

const CENTS = 100;

// A limit that does not parse stops the job that reads it, so nothing is spent by it either
export function runLimitsFromEnv(markup: number, env: NodeJS.ProcessEnv = process.env): RunLimits {
  const costOf = (raw: string | undefined): number | null => {
    const value = Number(raw);
    return raw && Number.isFinite(value) && value > 0 ? Math.ceil(value * markup * CENTS) / CENTS : null;
  };
  return { translateUsd: costOf(env.TRANSLATE_BUDGET_USD), embedUsd: costOf(env.EMBED_BUDGET_USD) };
}

// Control characters have no place in a name, and Postgres text cannot hold NUL
const CONTROL_CHARS = /\p{Cc}/u;

export function competitorName(value: string): string {
  const name = value.trim();
  if (!name || name.length > MAX_NAME_CHARS || CONTROL_CHARS.test(name)) {
    throw new CompetitorInputError(`a competitor's name is 1 to ${MAX_NAME_CHARS} characters on one line`);
  }
  return name;
}

interface SavedRow extends Omit<CompetitorSettings, "isInDatabase"> {
  updatedAt: Date;
  updatedById: number | null;
  updatedBy: { login: string } | null;
}

export interface SourceRow {
  name: string;
  competitor: SavedRow | null;
}

// source: undefined for a competitor never imported
export function competitorCard(code: CompetitorCode, source: SourceRow | undefined, env: NodeJS.ProcessEnv = process.env):
  CompetitorCard {
  const row = source?.competitor;
  const { serviceSource, photoHosts, isImportOn, isNightlyEmbedOn } = row ?? envSettings(code, env);
  return {
    code, name: source?.name ?? envName(code, env) ?? code, isSetUp: Boolean(row), hasSource: serviceSource !== null,
    server: { serviceSource, photoHosts: photoHosts?.split(",").map((entry) => entry.trim()).filter(Boolean) ?? [] },
    isImportOn, isNightlyEmbedOn,
    updatedAt: row && row.updatedById !== null ? row.updatedAt.toISOString() : null, updatedBy: row?.updatedBy?.login ?? null,
  };
}

const SOURCE_SELECT = {
  code: true, name: true,
  competitor: { select: { ...SETTINGS_FIELDS, updatedAt: true, updatedById: true, updatedBy: { select: { login: true } } } },
} as const;

export function createCompetitorSettingsService(db: PrismaClient, limits: RunLimits): CompetitorSettingsService {
  return {
    limits,
    async list() {
      const rows = await db.source.findMany({ where: { kind: "competitor" }, select: SOURCE_SELECT });
      const sources = new Map(rows.map((row) => [row.code, row]));
      return COMPETITOR_CODES.map((code) => competitorCard(code, sources.get(code)));
    },
    async save(code, input, userId) {
      if (!isCompetitorCode(code)) return null;
      const name = competitorName(input.name);
      const { isImportOn, isNightlyEmbedOn, seen } = input;
      const source = await db.source.findFirst({
        where: { code, kind: "competitor", competitor: { isNot: null } }, select: { id: true },
      });
      if (!source) return null;
      if (isImportOn && seen.serviceSource === null) {
        throw new CompetitorInputError(`${code} has no source of the collection service, there is nothing to import`);
      }
      const saved = await db.$transaction(async (transaction) => {
        const conflict = new CompetitorConflictError(`${code}: the settings were changed meanwhile`);
        // The source first, as the server's command locks them. A name the admin left alone is not written: it would
        // undo another's rename, and wait for an import that holds the row
        if (name !== seen.name) {
          const renamed = await transaction.source.updateMany({ where: { id: source.id, name: seen.name }, data: { name } });
          if (!renamed.count) throw conflict;
        }
        // One UPDATE that both compares and writes: of two saves at once the second finds the first one's switches
        const { count } = await transaction.competitorSettings.updateMany({
          where: {
            sourceId: source.id, serviceSource: seen.serviceSource, isImportOn: seen.isImportOn, isNightlyEmbedOn: seen.isNightlyEmbedOn,
          },
          data: { isImportOn, isNightlyEmbedOn, updatedAt: new Date(), updatedById: userId },
        });
        if (!count) throw conflict;
        return transaction.source.findUniqueOrThrow({ where: { id: source.id }, select: SOURCE_SELECT });
      });
      return competitorCard(code, saved);
    },
  };
}
