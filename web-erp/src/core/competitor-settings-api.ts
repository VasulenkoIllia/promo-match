// How the competitors are read (src/competitors/settings-routes.ts), on «Постачальники». The shapes are copied from
// src/competitors/settings-service.ts rather than imported.
import { call, JSON_HEADERS } from "./api";

const TIMEOUT_MS = 10_000;
export const MAX_NAME_CHARS = 80;

export interface CompetitorCard {
  code: string;
  name: string;
  // false: still read from the server's env, or not connected at all; the screen cannot change it
  isSetUp: boolean;
  // Whether it has a source in the collection service: without one there is nothing to import
  hasSource: boolean;
  // null for a manager
  server: { serviceSource: string | null; photoHosts: string[] } | null;
  isImportOn: boolean;
  isNightlyEmbedOn: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
}

export interface RunLimits {
  // USD; null: nothing is spent on it
  translateUsd: number | null;
  embedUsd: number | null;
}

export interface CompetitorCards {
  competitors: CompetitorCard[];
  // null for a manager
  limits: RunLimits | null;
}

interface Switches {
  isImportOn: boolean;
  isNightlyEmbedOn: boolean;
}

export interface CompetitorInput extends Switches {
  name: string;
}

// The form as it stands: what the server last said, with what the admin changed since. A source taken away meanwhile
// takes the import with it: its switch is then closed, and a change left in it would fail every save
export function draftOf(card: CompetitorCard, edits: Partial<CompetitorInput>): CompetitorInput {
  const { name, isImportOn, isNightlyEmbedOn } = { ...card, ...edits };
  return { name, isImportOn: isImportOn && card.hasSource, isNightlyEmbedOn };
}

export function isNameValid(name: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= MAX_NAME_CHARS;
}

// Of a site not connected yet the switches say nothing, unless its paid vectors are on
export function isConnected({ isSetUp, hasSource, isNightlyEmbedOn }: CompetitorCard): boolean {
  return isSetUp || hasSource || isNightlyEmbedOn;
}

type Saved = Pick<CompetitorCard, "updatedAt" | "updatedBy">;

// The last save from the screen among a competitor's settings and its online discount; null: none of them was saved there
export function lastSavedOf(...parts: (Saved | undefined)[]): { at: string; login: string } | null {
  const saved = parts.flatMap((part) => (part?.updatedAt && part.updatedBy ? [{ at: part.updatedAt, login: part.updatedBy }] : []));
  return saved.reduce<{ at: string; login: string } | null>(
    (last, each) => (last && Date.parse(last.at) >= Date.parse(each.at) ? last : each), null,
  );
}

export type PaidSwitch = "import" | "embed";

// The switches a save would turn on: each starts to spend, so the admin is asked first
export function turnedOn(card: CompetitorCard, input: CompetitorInput): PaidSwitch[] {
  return [
    ...(input.isImportOn && !card.isImportOn ? ["import" as const] : []),
    ...(input.isNightlyEmbedOn && !card.isNightlyEmbedOn ? ["embed" as const] : []),
  ];
}

export function fetchCompetitorSettings(signal: AbortSignal): Promise<CompetitorCards> {
  return call<CompetitorCards>("/api/competitors/settings", {}, TIMEOUT_MS, ["competitors"], signal);
}

// seen: the card the admin decided by. The server refuses the save (409) when its switches, its source or a name
// being changed are no longer so: a page left open must not turn back on what another admin turned off
export function saveCompetitorSettings(code: string, input: CompetitorInput, seen: CompetitorCard): Promise<CompetitorCard> {
  const { name, server, isImportOn, isNightlyEmbedOn } = seen;
  return call<CompetitorCard>(`/api/admin/competitors/${encodeURIComponent(code)}/settings`, {
    method: "PUT", headers: JSON_HEADERS,
    body: JSON.stringify({ ...input, name: input.name.trim(), seen: { name, serviceSource: server?.serviceSource ?? null, isImportOn, isNightlyEmbedOn } }),
  }, TIMEOUT_MS, []);
}
