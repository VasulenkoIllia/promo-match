import { beforeAll, describe, expect, it } from "vitest";
import type { ApiFailure } from "./api";
import { changedKeys, hasNoListFor, overridesOf, type SearchSettings, SETTING_KEYS } from "./search-settings";
import { beforeSwitchesText, changedNoteText, settingHint, settingName, settingsErrorText, valueName } from "./settings-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

const defaults: SearchSettings = {
  photoOrder: "mixed", photoText: "separate", isAllModelPhotos: false, hasImageTextList: true, hasTextPhotoList: true,
  hasTextTextList: true, isNameMatch: true, isParseQuery: true, isConditionPass: false, isFeatureCheck: false, colorLift: "weak",
  categoryLift: "weak", isOtherTypeSink: false, isExclusionSink: true,
};

describe("overridesOf", () => {
  it("sends only the settings changed on the page, in the screens' order", () => {
    const value = { ...defaults, isExclusionSink: false, photoOrder: "photo-decides" } as const;
    expect(overridesOf(value, defaults)).toEqual({ photoOrder: "photo-decides", isExclusionSink: false });
    expect(changedKeys(value, defaults)).toEqual(["photoOrder", "isExclusionSink"]);
    expect(overridesOf(defaults, defaults)).toEqual({});
  });
});

describe("hasNoListFor", () => {
  it("says a text alone has no list when both text lists are off, while a photo always has its own", () => {
    const noText = { ...defaults, hasTextPhotoList: false, hasTextTextList: false };
    expect(hasNoListFor(noText, false)).toBe(true);
    expect(hasNoListFor(noText, true)).toBe(false);
    expect(hasNoListFor({ ...noText, hasTextTextList: true }, false)).toBe(false);
  });
});

const VALUES = ["auto", "mixed", "photo-heavier", "photo-decides", "separate", "refine", "off", "weak", "strong", true, false] as const;

describe("the words of the settings", () => {
  let uk: Words;
  let en: Words;
  beforeAll(async () => {
    [uk, en] = await Promise.all([wordsIn("uk"), wordsIn("en")]);
  });

  it("names every setting and value in each language and explains the settings their names do not, without long dashes", () => {
    for (const words of [uk, en]) {
      const shown = [
        ...SETTING_KEYS.map((key) => settingName(words, key)),
        ...SETTING_KEYS.map((key) => settingHint(words, key)).filter((hint) => hint !== null),
        ...VALUES.map((value) => valueName(words, value)),
      ];
      expect(shown.every((word) => word.length > 0 && !/[—–]/.test(word) && !word.startsWith("settings."))).toBe(true);
    }
    expect(valueName(uk, "photo-heavier")).toBe("Фото важливіше");
    expect(valueName(uk, "auto")).toBe("Авто");
    expect(settingHint(uk, "photoOrder")).toContain("Авто");
    expect(settingHint(uk, "colorLift")).toBeNull();
    expect(SETTING_KEYS).not.toContain("isColorFirst");
    expect(valueName(uk, "strong")).toBe("Сильно");
    expect(valueName(uk, "refine")).toBe("Уточнює фото");
    expect(valueName(en, "auto")).toBe("Auto");
    expect(settingHint(en, "photoOrder")).toContain("Auto");
    expect(valueName(en, true)).toBe("on");
  });

  it("says which settings a search ran with changed", () => {
    const settings = { ...defaults, photoOrder: "photo-decides", isConditionPass: true } as const;
    expect(changedNoteText(uk, ["photoOrder", "isConditionPass"], settings))
      .toBe("Пошук ішов зі зміненими налаштуваннями: порядок, коли є фото (фото вирішує), суворі умови з тексту (увімкнено).");
    expect(changedNoteText(en, ["photoOrder", "isConditionPass"], settings))
      .toBe("The search ran with changed settings: order when there is a photo (photo decides), strict conditions from the text (on).");
  });

  it("keeps the capitals of a name inside a sentence", () => {
    expect(changedNoteText(uk, ["isFeatureCheck"], { ...defaults, isFeatureCheck: true }))
      .toBe("Пошук ішов зі зміненими налаштуваннями: перевіряти ознаки через Claude (увімкнено).");
    expect(beforeSwitchesText(uk, "photo-heavier")).toBe("До перемикачів: фото важливіше");
    expect(beforeSwitchesText(en, false)).toBe("Before the switches: off");
  });

  it("names the refusals of a save in the page's own words and any other status by its number", () => {
    const status = (code: number): ApiFailure => ({ kind: "status", status: code, detail: "refused" });
    expect(settingsErrorText(status(403)).message(uk)).toBe("Типові налаштування змінює лише адміністратор.");
    expect(settingsErrorText(status(403)).message(en)).toBe("Only the administrator changes the default settings.");
    expect(settingsErrorText(status(409)).message(en)).not.toMatch(/[Ѐ-ӿ]/);
  });
});
