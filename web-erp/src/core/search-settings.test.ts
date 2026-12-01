import { describe, expect, it } from "vitest";
import { changedKeys, hasNoListFor, overridesOf, type SearchSettings, SETTING_KEYS } from "./search-settings";
import { settingHint, settingName, settingsText, valueName } from "./settings-text";

const defaults: SearchSettings = {
  photoOrder: "mixed", photoText: "separate", isAllModelPhotos: false, hasImageTextList: true, hasTextPhotoList: true,
  hasTextTextList: true, isParseQuery: true, isConditionPass: false, isFeatureCheck: false, colorLift: "weak",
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

describe("the words of the settings", () => {
  it("names and explains every setting and names every value, without long dashes", () => {
    const words = [
      ...SETTING_KEYS.map(settingName),
      ...SETTING_KEYS.map(settingHint),
      ...(["auto", "mixed", "photo-heavier", "photo-decides", "separate", "refine", "off", "weak", "strong", true, false] as const)
        .map(valueName),
    ];
    expect(words.every((word) => word.length > 0 && !/[—–]/.test(word))).toBe(true);
    expect(valueName("photo-heavier")).toBe("Фото важливіше");
    expect(valueName("auto")).toBe("Авто");
    expect(settingHint("photoOrder")).toContain("Авто");
    expect(SETTING_KEYS).not.toContain("isColorFirst");
    expect(valueName("strong")).toBe("Сильно");
    expect(valueName("refine")).toBe("Уточнює фото");
  });

  it("says which settings a search ran with changed", () => {
    expect(settingsText.changedNote(["photoOrder", "isConditionPass"], { ...defaults, photoOrder: "photo-decides", isConditionPass: true }))
      .toBe("Пошук ішов зі зміненими налаштуваннями: порядок, коли є фото (фото вирішує), суворі умови з тексту (увімкнено).");
  });
});
