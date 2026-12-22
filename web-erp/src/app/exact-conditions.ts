// «Лише точні збіги» and the ticks of the conditions a query's text names (owner's decision 2026-12-22): what a search
// asks to hold and what the ticks then say. The switch is for every search until turned off; the ticks changed by hand
// are for the text they were shown for. Pure.
import type { ConditionKey, ExactAnswer, ExactConditions, SearchResponse } from "@/core/api";
import { CONDITION_KEYS } from "@/core/format";

export interface ExactChoice {
  isOn: boolean;
  // null: every condition of the text, as the switch says
  picked: { query: string; keys: ConditionKey[] } | null;
}

// A search on its way: its text and what it was asked to hold
export interface AskedSearch {
  query: string;
  exactConditions: ExactConditions | undefined;
}

export const EXACT_OFF: ExactChoice = { isOn: false, picked: null };

// What a search of this text asks for; undefined: it holds no condition
export function exactConditionsOf({ isOn, picked }: ExactChoice, query: string): ExactConditions | undefined {
  if (picked?.query === query.trim()) return picked.keys.length ? picked.keys : undefined;
  return isOn ? "all" : undefined;
}

// A tick pressed over those the results are held to. With the last one taken away nothing is exact any more, so the
// switch goes off and says so.
export function withTick(choice: ExactChoice, query: string, held: ConditionKey[], key: ConditionKey, isTicked: boolean): ExactChoice {
  const others = held.filter((each) => each !== key);
  const keys = isTicked ? [...others, key] : others;
  return { isOn: choice.isOn && keys.length > 0, picked: { query: query.trim(), keys } };
}

// The conditions of the text this screen has a word for: a newer server may name another
export function namedConditions({ exact }: SearchResponse): ExactAnswer["conditions"] {
  return (exact?.conditions ?? []).filter(({ key }) => CONDITION_KEYS.includes(key));
}

export function heldKeys(response: SearchResponse): ConditionKey[] {
  return namedConditions(response).filter((each) => each.isHeld).map(({ key }) => key);
}

// The ticks of the results shown: what they are held to, and while another search of their text runs, what it was asked
export function tickedKeys(response: SearchResponse, query: string, running: AskedSearch | null): ConditionKey[] {
  if (running?.query !== query) return heldKeys(response);
  const named = namedConditions(response).map(({ key }) => key);
  return running.exactConditions === "all" ? named : named.filter((key) => running.exactConditions?.includes(key));
}

// The switch turned changes the results shown only when some condition of theirs is not as it now says
export function isSwitchFelt(response: SearchResponse, isOn: boolean): boolean {
  return namedConditions(response).some(({ isHeld }) => isHeld !== isOn);
}

// Why exact matches hold nothing in the results of this text: it could not be read; it asks for several products, or for
// none (a number alone, "330 ml", is read only beside a photo); the settings turn its reading off; there is no text; it
// was not read, being a code or with the lists of a text off; or it names no condition the catalogue can confirm.
// null: it names some, and the ticks speak for themselves.
export type ExactIssue = "unread" | "several" | "noProduct" | "off" | "noText" | "notRead" | "none";

export function exactIssueOf(response: SearchResponse, query: string): ExactIssue | null {
  if (namedConditions(response).length) return null;
  const { queryParse, settings } = response;
  if (queryParse?.status === "unavailable") return "unread";
  if (queryParse) return queryParse.conditions.length > 1 ? "several" : queryParse.conditions.length ? "none" : "noProduct";
  if (!query) return "noText";
  return settings?.isParseQuery === false ? "off" : "notRead";
}
