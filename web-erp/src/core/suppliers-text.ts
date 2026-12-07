// The words of the suppliers' page (pages/SuppliersPage.tsx), kept beside text.ts, whose rules they follow. Each cell
// of the table is a few lines; a line that needs someone's attention is marked.
import type { ApiFailure } from "./api";
import type { RunSummary, RunView, SupplierStatus } from "./suppliers-api";
import { type ErrorText, formatNumber, plural } from "./text";
import { defaultStatusText, momentText, statusErrorText } from "./users-text";

export interface CellLine {
  text: string;
  isWarn: boolean;
}

const MODELS = { one: "модель", few: "моделі", many: "моделей" };
const VARIANTS = { one: "варіант", few: "варіанти", many: "варіантів" };

function line(text: string, isWarn = false): CellLine {
  return { text, isWarn };
}

// A run still marked running may have been stopped without its end written: it is not called running
function runText({ status, startedAt, finishedAt }: RunSummary): string {
  if (status === "running") return `почато ${momentText(startedAt)}, не завершено`;
  return `${momentText(finishedAt ?? startedAt)}, ${status === "succeeded" ? "успішно" : "збій"}`;
}

export function capitalized(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function catalogLines({ catalog }: SupplierStatus): CellLine[] {
  return [
    line(plural(catalog.models, MODELS)),
    line(plural(catalog.variants, VARIANTS)),
    line(`${formatNumber(catalog.photos)} фото`),
  ];
}

export function importLines({ lastImport, lastSucceededAt }: SupplierStatus): CellLine[] {
  if (!lastImport) return [line("Ще не імпортувався", true)];
  const lines = [line(capitalized(runText(lastImport)), lastImport.status !== "succeeded")];
  const { models } = lastImport;
  if (models) {
    lines.push(line(`Нових моделей ${formatNumber(models.created)}, змінених ${formatNumber(models.changed)}`));
    lines.push(line(`Зникли з фіду ${formatNumber(models.missing)}`));
    if (models.reactivated) lines.push(line(`Повернулись ${formatNumber(models.reactivated)}`));
  }
  if (lastImport.status !== "succeeded") {
    lines.push(lastSucceededAt
      ? line(`Останній успішний ${momentText(lastSucceededAt)}`)
      : line("Успішного імпорту ще не було", true));
  }
  return lines;
}

export function stockLines({ stock, catalog, lastSucceededAt }: SupplierStatus): CellLine[] {
  if (!stock.variants || !lastSucceededAt) {
    return [line("Даних про залишок немає", true), line("Фільтр залишку прибирає всі товари")];
  }
  return [
    line(`Варіантів ${formatNumber(stock.variants)} з ${formatNumber(catalog.variants)}`),
    line(`З імпорту ${momentText(lastSucceededAt)}`),
  ];
}

export function vectorLines({ vectors }: SupplierStatus): CellLine[] {
  const { photos, texts, lastRun } = vectors;
  const lines = [line(`Фото готові ${formatNumber(photos.ready)} з ${formatNumber(photos.inScope)}`)];
  if (photos.failed) lines.push(line(`Фото зі збоєм ${formatNumber(photos.failed)}`, true));
  if (photos.pending) lines.push(line(`Фото чекають ${formatNumber(photos.pending)}`, true));
  lines.push(line(`Тексти готові ${formatNumber(texts.ready)} з ${formatNumber(texts.models)}`));
  if (texts.stale) lines.push(line(`Тексти застаріли ${formatNumber(texts.stale)}`, true));
  if (texts.missing) lines.push(line(`Тексти без вектора ${formatNumber(texts.missing)}`, true));
  if (texts.withoutText) lines.push(line(`Без англійської назви ${formatNumber(texts.withoutText)}`));
  lines.push(lastRun
    ? line(`Запуск ${runText(lastRun)}`, lastRun.status !== "succeeded")
    : line("Векторів цієї моделі ще не рахували", true));
  return lines;
}

export function categoryLines({ categories }: SupplierStatus): CellLine[] {
  return [
    categories.modelsWithout
      ? line(`Без спільної категорії ${plural(categories.modelsWithout, MODELS)}`, true)
      : line("Усі моделі в спільних категоріях"),
    line(`Шляхів постачальника ${formatNumber(categories.paths)}`),
    line(`Без зіставлення ${formatNumber(categories.pathsWithout)}`, categories.pathsWithout > 0),
  ];
}

export function suppliersErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, defaultStatusText);
}

// ISO days, Monday 1, as the card's checkboxes name them
export const WEEKDAY_NAMES: Readonly<Record<number, { short: string; long: string }>> = {
  1: { short: "Пн", long: "понеділок" }, 2: { short: "Вт", long: "вівторок" }, 3: { short: "Ср", long: "середа" },
  4: { short: "Чт", long: "четвер" }, 5: { short: "Пт", long: "п'ятниця" }, 6: { short: "Сб", long: "субота" },
  7: { short: "Нд", long: "неділя" },
};
const ALL_DAYS = 7;
// The minute of each hour the server's cron starts the import at (docs/deployment.md, «Розклад»)
const IMPORT_MINUTE = 17;

export function weekdaysText(weekdays: number[]): string {
  if (weekdays.length >= ALL_DAYS) return "щодня";
  return weekdays.map((day) => WEEKDAY_NAMES[day]?.short ?? String(day)).join(", ");
}

// When the import of an hour starts, Kyiv's: 07:17
export function importTimeText(hour: number): string {
  return `${String(hour).padStart(2, "0")}:${IMPORT_MINUTE}`;
}

// «об одинадцятій» before the vowel, «о» before every other hour
const ELEVEN = 11;

function scheduleText(weekdays: number[], importHour: number): string {
  return `${weekdaysText(weekdays)} ${importHour === ELEVEN ? "об" : "о"} ${importTimeText(importHour)}`;
}

// The import of the supplier in a line of the table; a pause and a card not saved need someone's attention
export function scheduleLines({ schedule }: SupplierStatus): CellLine[] {
  if (!schedule.isSetUp) return [line("Не налаштовано: за розкладом не оновлюється", true)];
  const when = scheduleText(schedule.weekdays, schedule.importHour);
  if (schedule.isPaused) return [line("На паузі", true), line(`Коли відновити: ${when}`)];
  return [line(capitalized(when))];
}

function durationText(startedAt: string, finishedAt: string | null): string {
  if (!finishedAt) return "";
  const minutes = Math.round((Date.parse(finishedAt) - Date.parse(startedAt)) / 60_000);
  return minutes < 1 ? "менше хвилини" : `${formatNumber(minutes)} хв`;
}

// What a run did, in a line of the card's history
export function runResultText(run: RunView): string {
  if (run.kind === "embed") {
    if (!run.embedded) return "";
    return `Фото ${formatNumber(run.embedded.photos)}, тексти ${formatNumber(run.embedded.texts)}`;
  }
  const parts = run.models ? [
    `нових ${formatNumber(run.models.created)}`, `змінених ${formatNumber(run.models.changed)}`,
    `зникли ${formatNumber(run.models.missing)}`,
  ] : [];
  if (run.discountPercent !== null) parts.push(`знижка ${formatNumber(run.discountPercent)}%`);
  return capitalized(parts.join(", "));
}

export function runTimeText(run: RunView): string {
  const duration = durationText(run.startedAt, run.finishedAt);
  return duration ? `${momentText(run.startedAt)}, ${duration}` : momentText(run.startedAt);
}

export function settingsSaveErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => {
    switch (status) {
      case 400:
        return "Сервер не прийняв налаштування. Перевірте дні й знижку.";
      case 403:
        return "Змінювати налаштування може лише адміністратор. Оновіть сторінку.";
      case 404:
        return "Не знайшов цього постачальника. Оновіть сторінку.";
      default:
        return defaultStatusText(status);
    }
  });
}

export function supplierCardErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) =>
    (status === 404 ? "Такого постачальника немає. Поверніться до переліку." : defaultStatusText(status)));
}
