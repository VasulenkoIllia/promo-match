// How each competitor is read and paid for (docs/integrations.md, «Конкуренти», decision 2026-12-29): its source in the
// collection service, the hosts of its photos, its nightly import and its nightly vectors. They live in
// competitor_settings; a competitor without a row there is still read from the server's env (COMPETITOR_<X>_*), whole and
// never field by field: a source or a switch emptied in the database must not come back from the env and be paid for.
// The jobs read them at their start, the app on every use, so a change needs no restart. The repository is public: no
// value of a real site is here, in the tests or in the migrations.
import type { PrismaClient } from "../generated/prisma/client.js";
import { SOURCE_NAME } from "./scraper-api.js";
import { COMPETITOR_CODES, type CompetitorCode, envPrefix, isCompetitorCode } from "./supplier-codes.js";

export interface CompetitorSettings {
  // The source's name in the collection service; null: not read, and no prices on request
  serviceSource: string | null;
  // As src/competitors/photos.ts reads them (parsePhotoPlaces); null: text vectors only
  photoHosts: string | null;
  // The import without --only takes it: its new texts are then translated for money (TRANSLATE_BUDGET_USD)
  isImportOn: boolean;
  // The embeddings without --only take it: paid (EMBED_BUDGET_USD)
  isNightlyEmbedOn: boolean;
  // false: the env's, while the database has no row
  isInDatabase: boolean;
}

export type CompetitorSettingsMap = ReadonlyMap<CompetitorCode, CompetitorSettings>;

// The value of COMPETITOR_<X>_NIGHTLY_EMBED that turns the nightly vectors on
const ENV_ON = "on";

export function envSettings(code: CompetitorCode, env: NodeJS.ProcessEnv = process.env): CompetitorSettings {
  const prefix = envPrefix(code);
  const serviceSource = env[`${prefix}_SOURCE`] || null;
  return {
    serviceSource, photoHosts: env[`${prefix}_PHOTO_HOSTS`]?.trim() || null,
    // The env had no switch of its own for the import: a source named was read every night
    isImportOn: serviceSource !== null,
    isNightlyEmbedOn: env[`${prefix}_NIGHTLY_EMBED`]?.trim().toLowerCase() === ENV_ON,
    isInDatabase: false,
  };
}

// What the env calls the competitor; null: it does not say
export function envName(code: CompetitorCode, env: NodeJS.ProcessEnv = process.env): string | null {
  return env[`${envPrefix(code)}_NAME`]?.trim() || null;
}

export const SETTINGS_FIELDS = { serviceSource: true, photoHosts: true, isImportOn: true, isNightlyEmbedOn: true } as const;

// Every competitor the code knows, in its order
export async function readCompetitorSettings(db: PrismaClient, env: NodeJS.ProcessEnv = process.env):
  Promise<Map<CompetitorCode, CompetitorSettings>> {
  const rows = await db.competitorSettings.findMany({ select: { ...SETTINGS_FIELDS, source: { select: { code: true } } } });
  const saved = new Map(rows.map(({ source, ...settings }) => [source.code, settings]));
  return new Map(COMPETITOR_CODES.map((code) => {
    const row = saved.get(code);
    return [code, row ? { ...row, isInDatabase: true } : envSettings(code, env)];
  }));
}

// A code the map has not: a competitor nobody set up
const NOT_SET: CompetitorSettings = {
  serviceSource: null, photoHosts: null, isImportOn: false, isNightlyEmbedOn: false, isInDatabase: false,
};

export function settingsOf(code: CompetitorCode, settings: CompetitorSettingsMap): CompetitorSettings {
  return settings.get(code) ?? NOT_SET;
}

export interface NamedSources {
  sources: Partial<Record<CompetitorCode, string>>;
  // The competitors whose source could be no name of the service, for the log: only they go without. The database
  // refuses such a name itself
  broken: CompetitorCode[];
}

export function namedSources(settings: CompetitorSettingsMap): NamedSources {
  const named: NamedSources = { sources: {}, broken: [] };
  for (const [code, { serviceSource }] of settings) {
    if (serviceSource === null) continue;
    if (SOURCE_NAME.test(serviceSource)) named.sources[code] = serviceSource;
    else named.broken.push(code);
  }
  return named;
}

// Of codes read from the database: those with paid nightly vectors, with a line on each left out. --only takes a
// competitor whatever the switch says, so the vectors of one just imported wait for the owner's first run by hand
// (decision 2026-12-01)
export function nightlyEmbedCompetitors(codes: string[], settings: CompetitorSettingsMap, log: (line: string) => void):
  CompetitorCode[] {
  return codes.filter(isCompetitorCode).filter((code) => {
    const { isNightlyEmbedOn } = settingsOf(code, settings);
    if (!isNightlyEmbedOn) log(`${code}: nightly vectors are off, none without --only ${code}`);
    return isNightlyEmbedOn;
  });
}
