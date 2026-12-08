import { beforeAll, describe, expect, it } from "vitest";
import type { RunView, SupplierStatus } from "./suppliers-api";
import {
  catalogLines, categoryLines, importLines, importTimeText, runResultText, runTimeText, scheduleLines,
  settingsSaveErrorText, stockLines, supplierCardErrorText, vectorLines, weekdayName, weekdaysText,
} from "./suppliers-text";
import { momentText, type Words } from "./words";
import { wordsIn } from "./words-fixture";

const STARTED = "2026-11-06T18:05:10.000Z";
const FINISHED = "2026-11-06T18:05:19.000Z";
const EARLIER = "2026-11-05T09:00:00.000Z";

let uk: Words;
let en: Words;

beforeAll(async () => {
  uk = await wordsIn("uk");
  en = await wordsIn("en");
});

function supplier(overrides: Partial<SupplierStatus> = {}): SupplierStatus {
  return {
    code: "makito",
    name: "Makito",
    catalog: { models: 4606, variants: 17_705, photos: 35_902 },
    lastImport: {
      status: "succeeded", startedAt: STARTED, finishedAt: FINISHED,
      models: { created: 0, changed: 2, missing: 43, reactivated: 0 },
    },
    lastSucceededAt: FINISHED,
    stock: { variants: 16_753 },
    vectors: {
      photos: { inScope: 26_322, ready: 26_322, failed: 0, pending: 0 },
      texts: { models: 4606, ready: 4606, stale: 0, missing: 0, withoutText: 0 },
      lastRun: { status: "succeeded", startedAt: EARLIER, finishedAt: EARLIER },
    },
    categories: { paths: 214, pathsWithout: 0, modelsWithout: 0 },
    schedule: { isSetUp: true, isPaused: false, weekdays: [1, 2, 3, 4, 5, 6, 7], importHour: 1 },
    ...overrides,
  };
}

const texts = (lines: { text: string }[]) => lines.map((each) => each.text);
const warned = (lines: { text: string; isWarn: boolean }[]) => lines.filter((each) => each.isWarn).map((each) => each.text);
const n = (value: number) => uk.format.number(value);

const PLURAL_COUNTS = [1, 2, 5, 11, 21, 22, 25, 101];

describe("catalogLines", () => {
  it("names the counts in their plural forms", () => {
    expect(texts(catalogLines(uk, supplier({ catalog: { models: 1, variants: 3, photos: 5 } }))))
      .toEqual(["1 модель", "3 варіанти", "5 фото"]);
  });

  it("picks the Ukrainian plural form of each count", () => {
    const lines = PLURAL_COUNTS.map((count) =>
      texts(catalogLines(uk, supplier({ catalog: { models: count, variants: count, photos: count } }))));
    expect(lines.map(([models]) => models)).toEqual([
      "1 модель", "2 моделі", "5 моделей", "11 моделей", "21 модель", "22 моделі", "25 моделей", "101 модель",
    ]);
    expect(lines.map(([, variants]) => variants)).toEqual([
      "1 варіант", "2 варіанти", "5 варіантів", "11 варіантів", "21 варіант", "22 варіанти", "25 варіантів", "101 варіант",
    ]);
    expect(lines.map(([, , photos]) => photos)).toEqual(PLURAL_COUNTS.map((count) => `${count} фото`));
  });

  it("picks the English plural form of each count", () => {
    const lines = PLURAL_COUNTS.map((count) =>
      texts(catalogLines(en, supplier({ catalog: { models: count, variants: count, photos: count } }))));
    expect(lines.map(([models]) => models)).toEqual([
      "1 model", "2 models", "5 models", "11 models", "21 models", "22 models", "25 models", "101 models",
    ]);
    expect(lines[0]).toEqual(["1 model", "1 variant", "1 photo"]);
    expect(lines[5]).toEqual(["22 models", "22 variants", "22 photos"]);
  });

  it("writes a large count in the locale of the language", () => {
    expect(texts(catalogLines(en, supplier()))).toEqual(["4,606 models", "17,705 variants", "35,902 photos"]);
    expect(texts(catalogLines(uk, supplier()))[1]).toBe(`${n(17_705)} варіантів`);
  });
});

describe("importLines", () => {
  it("shows a succeeded import with its models' changes and nothing to look at", () => {
    const lines = importLines(uk, supplier());
    expect(texts(lines)).toEqual([`${momentText(uk, FINISHED)}, успішно`, "Нових моделей 0, змінених 2", "Зникли з фіду 43"]);
    expect(warned(lines)).toEqual([]);
  });

  it("marks a failed import and names the last that succeeded", () => {
    const lines = importLines(uk, supplier({
      lastImport: { status: "failed", startedAt: STARTED, finishedAt: FINISHED, models: null },
      lastSucceededAt: EARLIER,
    }));
    expect(texts(lines)).toEqual([`${momentText(uk, FINISHED)}, збій`, `Останній успішний ${momentText(uk, EARLIER)}`]);
    expect(warned(lines)).toEqual([`${momentText(uk, FINISHED)}, збій`]);
  });

  it("does not call a run without its end running", () => {
    const lines = importLines(uk, supplier({
      lastImport: { status: "running", startedAt: STARTED, finishedAt: null, models: null }, lastSucceededAt: null,
    }));
    expect(texts(lines)).toEqual([`Почато ${momentText(uk, STARTED)}, не завершено`, "Успішного імпорту ще не було"]);
    expect(warned(lines)).toHaveLength(2);
  });

  it("says when a supplier was never imported", () => {
    expect(warned(importLines(uk, supplier({ lastImport: null, lastSucceededAt: null })))).toEqual(["Ще не імпортувався"]);
  });

  it("names the models back in the feed only when there are some", () => {
    const lines = importLines(uk, supplier({
      lastImport: { status: "succeeded", startedAt: STARTED, finishedAt: FINISHED,
        models: { created: 1, changed: 0, missing: 0, reactivated: 4 } },
    }));
    expect(texts(lines).slice(1)).toEqual(["Нових моделей 1, змінених 0", "Зникли з фіду 0", "Повернулись 4"]);
  });

  it("speaks English with the dates of its locale", () => {
    expect(texts(importLines(en, supplier()))).toEqual([
      `${momentText(en, FINISHED)}, succeeded`, "New models 0, changed 2", "Gone from the feed 43",
    ]);
    expect(momentText(en, FINISHED)).not.toBe(momentText(uk, FINISHED));
    const running = importLines(en, supplier({
      lastImport: { status: "running", startedAt: STARTED, finishedAt: null, models: null }, lastSucceededAt: null,
    }));
    expect(texts(running)).toEqual([`Started ${momentText(en, STARTED)}, not finished`, "No successful import yet"]);
  });
});

describe("stockLines", () => {
  it("counts the variants with fresh stock out of all", () => {
    expect(texts(stockLines(uk, supplier())))
      .toEqual([`Варіантів ${n(16_753)} з ${n(17_705)}`, `З імпорту ${momentText(uk, FINISHED)}`]);
    expect(texts(stockLines(en, supplier())))
      .toEqual(["Variants 16,753 of 17,705", `From the import of ${momentText(en, FINISHED)}`]);
  });

  it("warns that the minimum stock filter drops a supplier without stock", () => {
    const lines = stockLines(uk, supplier({ stock: { variants: 0 } }));
    expect(warned(lines)).toEqual(["Даних про залишок немає"]);
    expect(texts(lines)).toContain("Фільтр залишку прибирає всі товари");
  });
});

describe("vectorLines", () => {
  it("shows ready vectors alone when nothing is left", () => {
    const lines = vectorLines(uk, supplier());
    expect(texts(lines)).toEqual([
      `Фото готові ${n(26_322)} з ${n(26_322)}`, `Тексти готові ${n(4606)} з ${n(4606)}`,
      `Запуск ${momentText(uk, EARLIER)}, успішно`,
    ]);
    expect(warned(lines)).toEqual([]);
  });

  it("marks what still needs a run", () => {
    const lines = vectorLines(uk, supplier({ vectors: {
      photos: { inScope: 100, ready: 90, failed: 3, pending: 7 },
      texts: { models: 50, ready: 45, stale: 2, missing: 1, withoutText: 2 },
      lastRun: null,
    } }));
    expect(warned(lines)).toEqual([
      "Фото зі збоєм 3", "Фото чекають 7", "Тексти застаріли 2", "Тексти без вектора 1", "Векторів цієї моделі ще не рахували",
    ]);
    expect(texts(lines)).toContain("Без англійської назви 2");
  });
});

describe("categoryLines", () => {
  it("is quiet when every model is in a shared category", () => {
    const lines = categoryLines(uk, supplier());
    expect(texts(lines)).toEqual(["Усі моделі в спільних категоріях", "Шляхів постачальника 214", "Без зіставлення 0"]);
    expect(warned(lines)).toEqual([]);
  });

  it("marks the models and paths outside the shared list", () => {
    const lines = categoryLines(uk, supplier({ categories: { paths: 216, pathsWithout: 2, modelsWithout: 225 } }));
    expect(warned(lines)).toEqual(["Без спільної категорії 225 моделей", "Без зіставлення 2"]);
  });

  it("counts the models without a shared category in the plural forms of each language", () => {
    const without = (words: Words) => PLURAL_COUNTS.map((count) =>
      texts(categoryLines(words, supplier({ categories: { paths: 1, pathsWithout: 0, modelsWithout: count } })))[0]);
    expect(without(uk)).toEqual([
      "Без спільної категорії 1 модель", "Без спільної категорії 2 моделі", "Без спільної категорії 5 моделей",
      "Без спільної категорії 11 моделей", "Без спільної категорії 21 модель", "Без спільної категорії 22 моделі",
      "Без спільної категорії 25 моделей", "Без спільної категорії 101 модель",
    ]);
    expect(without(en)).toEqual(PLURAL_COUNTS.map((count) =>
      `${count} ${count === 1 ? "model" : "models"} without a shared category`));
  });
});

describe("scheduleLines", () => {
  it("says every day, some days with the time, a pause and a card not saved, the last two marked", () => {
    expect(texts(scheduleLines(uk, supplier()))).toEqual(["Щодня о 01:17"]);
    const someDays = { isSetUp: true, isPaused: false, weekdays: [1, 4], importHour: 7 };
    expect(texts(scheduleLines(uk, supplier({ schedule: someDays })))).toEqual(["Пн, Чт о 07:17"]);
    const paused = scheduleLines(uk, supplier({
      schedule: { isSetUp: true, isPaused: true, weekdays: [1, 2, 3, 4, 5, 6, 7], importHour: 14 },
    }));
    expect(warned(paused)).toEqual(["На паузі"]);
    expect(texts(paused)[1]).toBe("Коли відновити: щодня о 14:17");
    const notSetUp = { isSetUp: false, isPaused: true, weekdays: [1], importHour: 1 };
    expect(warned(scheduleLines(uk, supplier({ schedule: notSetUp })))).toHaveLength(1);
    expect(weekdaysText(uk, [6, 7])).toBe("Сб, Нд");
    const eleven = { isSetUp: true, isPaused: false, weekdays: [2], importHour: 11 };
    expect(texts(scheduleLines(uk, supplier({ schedule: eleven })))).toEqual(["Вт об 11:17"]);
    expect(importTimeText(0)).toBe("00:17");
    expect(importTimeText(23)).toBe("23:17");
  });

  it("speaks English without the Ukrainian preposition before eleven", () => {
    expect(texts(scheduleLines(en, supplier()))).toEqual(["Every day at 01:17"]);
    const eleven = { isSetUp: true, isPaused: false, weekdays: [2, 5], importHour: 11 };
    expect(texts(scheduleLines(en, supplier({ schedule: eleven })))).toEqual(["Tue, Fri at 11:17"]);
    const paused = { isSetUp: true, isPaused: true, weekdays: [1, 2, 3, 4, 5, 6, 7], importHour: 14 };
    expect(texts(scheduleLines(en, supplier({ schedule: paused })))).toEqual(["Paused", "When resumed: every day at 14:17"]);
  });

  it("names a day in full for the card's checkboxes, and a day it does not know by its number", () => {
    expect(weekdayName(uk, 5, "long")).toBe("п'ятниця");
    expect(weekdayName(en, 7, "long")).toBe("Sunday");
    expect(weekdayName(en, 8, "short")).toBe("8");
  });
});

describe("runResultText", () => {
  const run: RunView = {
    id: 1, kind: "catalog", status: "succeeded", startedAt: STARTED, finishedAt: "2026-11-06T18:20:10.000Z",
    models: { created: 2, changed: 5, missing: 1, reactivated: 0 }, discountPercent: 25, embedded: null, error: null,
  };

  it("says what an import changed and the discount it priced with, and how long it took", () => {
    expect(runResultText(uk, run)).toBe("Нових 2, змінених 5, зникли 1, знижка 25%");
    expect(runResultText(uk, { ...run, models: null, discountPercent: null })).toBe("");
    expect(runTimeText(uk, run)).toBe(`${momentText(uk, STARTED)}, 15 хв`);
    expect(runTimeText(uk, { ...run, finishedAt: null })).toBe(momentText(uk, STARTED));
    expect(runTimeText(uk, { ...run, finishedAt: "2026-11-06T18:05:30.000Z" })).toBe(`${momentText(uk, STARTED)}, менше хвилини`);
  });

  it("says what an embeddings run embedded, not what it cost", () => {
    const embed: RunView = {
      ...run, kind: "embed", models: null, discountPercent: null, embedded: { provider: "gemini", photos: 1200, texts: 4 },
    };
    expect(runResultText(uk, embed)).toBe(`Фото ${n(1200)}, тексти 4`);
    expect(runResultText(en, embed)).toBe("Photos 1,200, texts 4");
  });

  it("speaks English", () => {
    expect(runResultText(en, run)).toBe("New 2, changed 5, gone 1, discount 25%");
    expect(runTimeText(en, run)).toBe(`${momentText(en, STARTED)}, 15 min`);
  });
});

describe("the errors of the card and its settings", () => {
  const status = (code: number) => ({ kind: "status" as const, status: code, detail: "refused" });

  it("names the save's own statuses in each language and any other by its number", () => {
    expect(settingsSaveErrorText(status(404)).message(uk)).toBe("Не знайшов цього постачальника. Оновіть сторінку.");
    expect(settingsSaveErrorText(status(404)).message(en)).toBe("I could not find this supplier. Reload the page.");
    expect(settingsSaveErrorText(status(409)).message(uk)).toBe(uk.t("errors.status", { status: 409 }));
    expect(settingsSaveErrorText(status(400)).detail).toBe("refused");
  });

  it("says a card that is not there", () => {
    expect(supplierCardErrorText(status(404)).message(uk)).toBe("Такого постачальника немає. Поверніться до переліку.");
    expect(supplierCardErrorText(status(404)).message(en)).toBe("There is no such supplier. Go back to the list.");
  });
});
