// The words of the search settings (app/SettingField.tsx, pages/SearchSettingsPage.tsx, search/SettingsBlock.tsx), their
// strings in i18n settings, beside text.ts, whose rules they follow
import type { ApiFailure } from "./api";
import type { SearchSettings, SettingKey } from "./search-settings";
import { defaultStatusText, type ErrorText, isOneOf, statusErrorText } from "./text";
import type { Words } from "./words";

export function settingName({ t }: Words, key: SettingKey): string {
  return t(`settings.fields.${key}.name`);
}

// Their names say it all
const PLAIN_SETTINGS = ["hasImageTextList", "hasTextPhotoList", "hasTextTextList", "colorLift", "categoryLift"] as const;

// null: none is needed
export function settingHint({ t }: Words, key: SettingKey): string | null {
  return isOneOf(PLAIN_SETTINGS, key) ? null : t(`settings.fields.${key}.hint`);
}

// No two settings share a value of a choice; a switch is on or off
export function valueName({ t }: Words, value: SearchSettings[SettingKey]): string {
  if (typeof value === "boolean") return t(value ? "settings.switch.on" : "settings.switch.off");
  return t(`settings.choices.${value}`);
}

// A name or a value inside a sentence: its first letter small, the rest as it is, so that Claude and AI keep theirs
function inSentence({ format }: Words, name: string): string {
  return name.charAt(0).toLocaleLowerCase(format.locale) + name.slice(1);
}

// Beside a setting of the admin's page: its value in the search of before the switches
export function beforeSwitchesText(words: Words, value: SearchSettings[SettingKey]): string {
  return words.t("settings.beforeSwitches", { value: inSentence(words, valueName(words, value)) });
}

// Under the results: the settings a search ran with changed, each with the value it had
export function changedNoteText(words: Words, keys: SettingKey[], settings: SearchSettings): string {
  const list = keys.map((key) => words.t("settings.changedItem", {
    name: inSentence(words, settingName(words, key)),
    value: inSentence(words, valueName(words, settings[key])),
  })).join(", ");
  return words.t("settings.changedNote", { list });
}

// The statuses the settings name in words of their own (i18n settings.errors)
const SETTINGS_STATUSES = [400, 403] as const;

export function settingsErrorText(failure: ApiFailure): ErrorText {
  return statusErrorText(failure, (status) => (isOneOf(SETTINGS_STATUSES, status)
    ? ({ t }) => t(`settings.errors.${status}`)
    : defaultStatusText(status)));
}
