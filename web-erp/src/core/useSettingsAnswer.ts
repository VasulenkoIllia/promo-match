// The search settings read from GET /api/search/settings as a page holds them (search/use-search.ts, useSettingsSource)
import type { SettingsAnswer } from "./search-settings";
import type { ErrorText } from "./text";

export type AnswerState = { kind: "loading" } | { kind: "ok"; answer: SettingsAnswer } | { kind: "error"; error: ErrorText };

export interface SettingsSource {
  state: AnswerState;
  // After a failed read: shows the loading again
  retry: () => void;
  // Reads again and keeps what it has meanwhile: the defaults may have changed on the server
  refresh: () => void;
  // The answer of a save, and a read after it, so a read begun before the save does not bring back the old defaults
  replace: (answer: SettingsAnswer) => void;
}
