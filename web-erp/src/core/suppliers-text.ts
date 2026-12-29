// The words of the suppliers' page (pages/SuppliersPage.tsx) and the supplier's card (pages/SupplierPage.tsx), their
// strings in i18n suppliers and supplier, kept beside text.ts, whose rules they follow. Each cell of the table is a few
// lines; a line that needs someone's attention is marked.
import type { ApiFailure } from "./api";
import type { RunSummary, RunView, SupplierStatus } from "./suppliers-api";
import { defaultStatusText, type ErrorText, isOneOf, statusErrorText } from "./text";
import { momentText, type Words } from "./words";

export interface CellLine {
  text: string;
  isWarn: boolean;
}

function line(text: string, isWarn = false): CellLine {
  return { text, isWarn };
}

// A run still marked running may have been stopped without its end written: it is not called running
function runText(words: Words, { status, startedAt, finishedAt }: RunSummary): string {
  const at = momentText(words, status === "running" ? startedAt : finishedAt ?? startedAt);
  return words.t(`suppliers.lines.run.${status === "running" || status === "succeeded" ? status : "failed"}`, { at });
}

export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function catalogLines({ t }: Words, { catalog }: SupplierStatus): CellLine[] {
  return [
    line(t("suppliers.lines.models", { count: catalog.models })),
    line(t("suppliers.lines.variants", { count: catalog.variants })),
    line(t("suppliers.lines.photos", { count: catalog.photos })),
  ];
}

export function importLines(words: Words, { lastImport, lastSucceededAt }: SupplierStatus): CellLine[] {
  const { t } = words;
  if (!lastImport) return [line(t("suppliers.lines.neverImported"), true)];
  const lines = [line(capitalized(runText(words, lastImport)), lastImport.status !== "succeeded")];
  const { models } = lastImport;
  if (models) {
    lines.push(line(t("suppliers.lines.modelsChanged", { created: models.created, changed: models.changed })));
    lines.push(line(t("suppliers.lines.modelsMissing", { missing: models.missing })));
    if (models.reactivated) lines.push(line(t("suppliers.lines.modelsBack", { reactivated: models.reactivated })));
  }
  if (lastImport.status !== "succeeded") {
    lines.push(lastSucceededAt
      ? line(t("suppliers.lines.lastSucceeded", { at: momentText(words, lastSucceededAt) }))
      : line(t("suppliers.lines.neverSucceeded"), true));
  }
  return lines;
}

export function stockLines(words: Words, { stock, catalog, lastSucceededAt }: SupplierStatus): CellLine[] {
  const { t } = words;
  if (!stock.variants || !lastSucceededAt) {
    return [line(t("suppliers.lines.noStock"), true), line(t("suppliers.lines.noStockFilter"))];
  }
  return [
    line(t("suppliers.lines.stockVariants", { fresh: stock.variants, total: catalog.variants })),
    line(t("suppliers.lines.stockFrom", { at: momentText(words, lastSucceededAt) })),
  ];
}

export function vectorLines(words: Words, { vectors }: SupplierStatus): CellLine[] {
  const { t } = words;
  const { photos, texts, lastRun } = vectors;
  const lines = [line(t("suppliers.lines.photosReady", { ready: photos.ready, total: photos.inScope }))];
  if (photos.failed) lines.push(line(t("suppliers.lines.photosFailed", { failed: photos.failed }), true));
  if (photos.pending) lines.push(line(t("suppliers.lines.photosPending", { pending: photos.pending }), true));
  lines.push(line(t("suppliers.lines.textsReady", { ready: texts.ready, total: texts.models })));
  if (texts.stale) lines.push(line(t("suppliers.lines.textsStale", { stale: texts.stale }), true));
  if (texts.missing) lines.push(line(t("suppliers.lines.textsMissing", { missing: texts.missing }), true));
  if (texts.withoutText) lines.push(line(t("suppliers.lines.withoutEnglish", { models: texts.withoutText })));
  lines.push(lastRun
    ? line(t("suppliers.lines.vectorRun", { run: runText(words, lastRun) }), lastRun.status !== "succeeded")
    : line(t("suppliers.lines.noVectors"), true));
  return lines;
}

export function categoryLines({ t }: Words, { categories }: SupplierStatus): CellLine[] {
  return [
    categories.modelsWithout
      ? line(t("suppliers.lines.withoutCategory", { count: categories.modelsWithout }), true)
      : line(t("suppliers.lines.allInCategories")),
    line(t("suppliers.lines.paths", { paths: categories.paths })),
    line(t("suppliers.lines.pathsWithout", { paths: categories.pathsWithout }), categories.pathsWithout > 0),
  ];
}

export function suppliersErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, defaultStatusText);
}

// ISO days, Monday 1, by their keys in i18n suppliers.days
const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const ALL_DAYS = DAY_KEYS.length;
// The minute of each hour the server's cron starts the import at (docs/deployment.md, «Розклад»)
const IMPORT_MINUTE = 17;

// A day as the card's checkboxes (long) and the schedule lines (short) name it; a day a newer server sends is its number
export function weekdayName({ t }: Words, day: number, width: "short" | "long"): string {
  const key = DAY_KEYS[day - 1];
  return key ? t(`suppliers.days.${key}.${width}`) : String(day);
}

export function weekdaysText(words: Words, weekdays: number[]): string {
  if (weekdays.length >= ALL_DAYS) return words.t("suppliers.schedule.everyDay");
  return weekdays.map((day) => weekdayName(words, day, "short")).join(", ");
}

// When the import of an hour starts, Kyiv's: 07:17, the same in every language of the screen
export function importTimeText(hour: number): string {
  return `${String(hour).padStart(2, "0")}:${IMPORT_MINUTE}`;
}

// Ukrainian puts another preposition before eleven o'clock: a key of its own, the same words as `at` in other languages
const ELEVEN = 11;

function scheduleText(words: Words, weekdays: number[], importHour: number): string {
  const values = { days: weekdaysText(words, weekdays), time: importTimeText(importHour) };
  return importHour === ELEVEN ? words.t("suppliers.schedule.atEleven", values) : words.t("suppliers.schedule.at", values);
}

// The import of the supplier in a line of the table; a pause and a card not saved need someone's attention
export function scheduleLines(words: Words, { schedule }: SupplierStatus): CellLine[] {
  const { t } = words;
  if (!schedule.isSetUp) return [line(t("suppliers.schedule.notSetUp"), true)];
  const when = scheduleText(words, schedule.weekdays, schedule.importHour);
  if (schedule.isPaused) return [line(t("suppliers.schedule.paused"), true), line(t("suppliers.schedule.resumeAt", { when }))];
  return [line(capitalized(when))];
}

const MINUTE_MS = 60_000;

function durationText({ t }: Words, startedAt: string, finishedAt: string | null): string {
  if (!finishedAt) return "";
  const minutes = Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / MINUTE_MS);
  return minutes < 1 ? t("supplier.run.underMinute") : t("supplier.run.minutes", { minutes });
}

// What a run did, in a line of the card's history
export function runResultText({ t }: Words, run: RunView): string {
  if (run.kind === "embed") {
    if (!run.embedded) return "";
    return t("supplier.run.embedded", { photos: run.embedded.photos, texts: run.embedded.texts });
  }
  const parts = run.models
    ? [t("supplier.run.models", { created: run.models.created, changed: run.models.changed, missing: run.models.missing })]
    : [];
  if (run.discountPercent !== null) parts.push(t("supplier.run.discount", { percent: run.discountPercent }));
  return capitalized(parts.join(", "));
}

export function runTimeText(words: Words, run: RunView): string {
  const duration = durationText(words, run.startedAt, run.finishedAt);
  const at = momentText(words, run.startedAt);
  return duration ? `${at}, ${duration}` : at;
}

// The statuses the settings' save and the card name in words of their own (i18n supplier.saveErrors, cardErrors,
// suppliers.competitors.saveErrors)
const SAVE_STATUSES = [400, 403, 404] as const;
const COMPETITOR_SAVE_STATUSES = [400, 403, 404, 409] as const;
const CARD_STATUSES = [404] as const;

export function settingsSaveErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(SAVE_STATUSES, status)
    ? ({ t }) => t(`supplier.saveErrors.${status}`)
    : defaultStatusText(status)));
}

export function onlineDiscountSaveErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(SAVE_STATUSES, status)
    ? ({ t }) => t(`suppliers.online.saveErrors.${status}`)
    : defaultStatusText(status)));
}

export function competitorSaveErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(COMPETITOR_SAVE_STATUSES, status)
    ? ({ t }) => t(`suppliers.competitors.saveErrors.${status}`)
    : defaultStatusText(status)));
}

export function supplierCardErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(CARD_STATUSES, status)
    ? ({ t }) => t(`supplier.cardErrors.${status}`)
    : defaultStatusText(status)));
}
