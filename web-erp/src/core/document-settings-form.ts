// The form of «Налаштування документів» (pages/DocumentSettingsPage.tsx): every field as typed, by one flat id, what a
// save sends of them and which of them stop it. Pure.
import { ApiError, type ApiFailure } from "./api";
import { isEmail } from "./clients-form";
import {
  type DocumentSettings, type DocumentSettingsChange, NUMBERED_KINDS, type NumberedKind, SETTING_NUMBERS, SETTING_TEXTS,
  type SettingNumber, type SettingText,
} from "./document-settings-api";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";

// The API's bounds (src/documents/settings-routes.ts, numbering.ts)
export const MAX_SETTING_TEXT_CHARS = 200;
export const MAX_PREFIX_CHARS = 20;
const MAX_NEXT_NUMBER = 999_999_998;
const PREFIX = /^[A-Za-z0-9/._-]*$/;
const NUMBER = /^\d{1,9}(?:[.,]\d{1,2})?$/;

export interface NumberRule {
  min: number;
  max: number;
  isWhole: boolean;
}

export const NUMBER_RULES: Record<SettingNumber, NumberRule> = {
  vatPercent: { min: 0, max: 100, isWhole: false },
  markupPercent: { min: 0, max: 1_000, isWhole: false },
  prepaymentPercent: { min: 1, max: 100, isWhole: true },
  offerValidDays: { min: 1, max: 365, isWhole: true },
  paymentDays: { min: 0, max: 365, isWhole: true },
};
export const SERIES_RULE: NumberRule = { min: 1, max: MAX_NEXT_NUMBER, isWhole: true };

export type FieldId = SettingText | SettingNumber | `${NumberedKind}.prefix` | `${NumberedKind}.nextNumber`;
export type SettingsDraft = Record<FieldId, string>;
// What is wrong in a field; taken: the server's word that the number has been given
export type FieldIssue = "number" | "email" | "prefix" | "iban" | "bic" | "taken";
export type FieldIssues = Partial<Record<FieldId, FieldIssue>>;

const tidy = (text: string) => text.replaceAll(/\s+/g, " ").trim();

export function settingsDraftOf({ settings, numbering }: DocumentSettings): SettingsDraft {
  const draft: Partial<SettingsDraft> = {};
  for (const key of SETTING_TEXTS) draft[key] = settings[key] ?? "";
  for (const key of SETTING_NUMBERS) draft[key] = settings[key] === null ? "" : String(settings[key]);
  for (const kind of NUMBERED_KINDS) {
    draft[`${kind}.prefix`] = numbering[kind].prefix;
    draft[`${kind}.nextNumber`] = String(numbering[kind].nextNumber);
  }
  return draft as SettingsDraft;
}

// A field of a number, a comma read as the decimal point; null for one out of its rule
function numberOf(value: string, { min, max, isWhole }: NumberRule): number | null {
  const trimmed = value.trim();
  if (!NUMBER.test(trimmed)) return null;
  const number = Number(trimmed.replace(",", "."));
  return number >= min && number <= max && (!isWhole || Number.isInteger(number)) ? number : null;
}

export interface CheckedSettings {
  change: DocumentSettingsChange;
  issues: FieldIssues;
}

// What the fields change of what is stored; a field with an issue is not in the change
export function checkedSettingsOf(stored: DocumentSettings, draft: SettingsDraft): CheckedSettings {
  const was = settingsDraftOf(stored);
  const isChanged = (id: FieldId) => tidy(draft[id]) !== tidy(was[id]);
  const issues: FieldIssues = {};
  const settings: NonNullable<DocumentSettingsChange["settings"]> = {};
  const numbering: NonNullable<DocumentSettingsChange["numbering"]> = {};
  for (const key of SETTING_TEXTS.filter(isChanged)) {
    if (key === "email" && tidy(draft.email) && !isEmail(draft.email)) issues.email = "email";
    else settings[key] = tidy(draft[key]) || null;
  }
  for (const key of SETTING_NUMBERS.filter(isChanged)) {
    const number = numberOf(draft[key], NUMBER_RULES[key]);
    // Only the markup may have no default
    if (number === null && !(key === "markupPercent" && !draft[key].trim())) issues[key] = "number";
    else settings[key] = number;
  }
  for (const kind of NUMBERED_KINDS) {
    const prefix = draft[`${kind}.prefix`].trim();
    const nextNumber = numberOf(draft[`${kind}.nextNumber`], SERIES_RULE);
    if (!PREFIX.test(prefix)) issues[`${kind}.prefix`] = "prefix";
    else if (isChanged(`${kind}.prefix`)) numbering[kind] = { prefix };
    if (nextNumber === null) issues[`${kind}.nextNumber`] = "number";
    else if (isChanged(`${kind}.nextNumber`)) numbering[kind] = { ...numbering[kind], nextNumber };
  }
  return {
    issues,
    change: { ...(Object.keys(settings).length ? { settings } : {}), ...(Object.keys(numbering).length ? { numbering } : {}) },
  };
}

interface Refusal {
  // What the server's line starts with
  field: string;
  line: string;
}

// The server's own checks start with the field, "iban: ..." or "client: ..." for a series, a line for each series refused
// (src/documents/settings.ts, numbering.ts); none for any other failure
function refusalsOf(error: unknown): Refusal[] {
  if (!(error instanceof ApiError) || error.failure.kind !== "status" || error.failure.status !== 400) return [];
  return (error.failure.detail ?? "").split("\n").map((line) => ({ field: /^(\w+): /.exec(line)?.[1] ?? "", line }));
}

// The fields a refusal names
export function refusedFieldsOf(error: unknown): FieldIssues {
  const issues: FieldIssues = {};
  for (const { field } of refusalsOf(error)) {
    if (field === "iban" || field === "bic" || field === "email") issues[field] = field;
    else if (isOneOf(NUMBERED_KINDS, field)) issues[`${field}.nextNumber`] = "taken";
  }
  return issues;
}

// The first free number, as the refusal of one given already ends (src/documents/numbering.ts)
const FREE_FROM = /, go on from (\d+) or above$/;

// The same of each series refused, where its line has one
export function freeNumbersOf(error: unknown): Partial<Record<NumberedKind, string>> {
  const free: Partial<Record<NumberedKind, string>> = {};
  for (const { field, line } of refusalsOf(error)) {
    const number = FREE_FROM.exec(line)?.[1];
    if (number !== undefined && isOneOf(NUMBERED_KINDS, field)) free[field] = number;
  }
  return free;
}

const SETTINGS_STATUSES = [400, 403] as const;

function documentSettingsErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(SETTINGS_STATUSES, status)
    ? ({ t }) => t(`documents.errors.${status}`)
    : defaultStatusText(status)));
}

// Where the refusal names a field, the field says what is wrong with it, and the server's own line adds nothing but the
// number to go on from, which is said here, for each series refused
export function documentSettingsErrorOf(error: unknown): ErrorText {
  const text = errorTextFor(error, documentSettingsErrorText);
  const issues = Object.values(refusedFieldsOf(error));
  if (!issues.includes("taken")) return issues.length ? { ...text, detail: null } : text;
  const numbers = freeNumbersOf(error);
  const free = NUMBERED_KINDS.flatMap((kind) => (numbers[kind] === undefined ? [] : [{ kind, number: numbers[kind] }]));
  const [first] = free;
  if (!first || free.length < refusalsOf(error).length) return text;
  if (free.length === 1) return { message: ({ t }) => t("documents.errors.taken", { number: first.number }), detail: null };
  return {
    message: ({ t }) => t("documents.errors.takenMany", {
      series: free.map(({ kind, number }) => t("documents.errors.takenSeries", { series: t(`documents.kinds.${kind}`), number })).join("; "),
    }),
    detail: null,
  };
}
