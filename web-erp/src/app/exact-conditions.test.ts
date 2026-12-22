import { describe, expect, it } from "vitest";
import type { ConditionKey, ExactAnswer, SearchResponse } from "@/core/api";
import { EXACT_OFF, exactConditionsOf, exactIssueOf, heldKeys, isSwitchFelt, namedConditions, tickedKeys, withTick } from "./exact-conditions";

const ON = { isOn: true, picked: null };
const TEXT = "пляшка, нержавійка, 600-650 мл";

const answer = (held: ConditionKey[]): ExactAnswer => ({
  conditions: (["volumeMl", "materials"] as const).map((key) => ({ key, models: 10, isHeld: held.includes(key) })), together: 4, hidden: null,
});
const parsed = (products: number): SearchResponse["queryParse"] => ({
  status: "ok", englishText: "bottle", conditions: Array.from({ length: products }, () => ({ volumeMl: null, materials: [], sizeCm: null })),
  suggestedFilters: { sharedCategories: [], colors: [], materials: [], price: null },
});
const response = (fields: Partial<SearchResponse>): SearchResponse => ({
  searchId: "s", model: "m", isComplete: true, hasCloseMatch: null, queryParse: parsed(1), tookMs: 1, results: [], ...fields,
});

describe("what a search asks to hold", () => {
  it("is nothing with the switch off, and every condition of any text with it on", () => {
    expect(exactConditionsOf(EXACT_OFF, TEXT)).toBeUndefined();
    expect(exactConditionsOf(ON, TEXT)).toBe("all");
    expect(exactConditionsOf(ON, "інший текст")).toBe("all");
  });

  it("is the ticked conditions for the text they were ticked on; another text goes by the switch", () => {
    const one = withTick(EXACT_OFF, `${TEXT} `, [], "materials", true);
    expect(exactConditionsOf(one, TEXT)).toEqual(["materials"]);
    expect(exactConditionsOf(one, "інший текст")).toBeUndefined();
    const fewer = withTick(ON, TEXT, ["volumeMl", "materials"], "volumeMl", false);
    expect(fewer.isOn).toBe(true);
    expect(exactConditionsOf(fewer, TEXT)).toEqual(["materials"]);
    expect(exactConditionsOf(fewer, "інший текст")).toBe("all");
  });

  it("is nothing once the last tick is taken away, and the switch says so", () => {
    const none = withTick(ON, TEXT, ["materials"], "materials", false);
    expect(none.isOn).toBe(false);
    expect(exactConditionsOf(none, TEXT)).toBeUndefined();
  });
});

describe("the ticks", () => {
  it("say what the results are held to, and while a search of their text runs what it was asked for", () => {
    const shown = response({ exact: answer(["volumeMl"]) });
    expect(tickedKeys(shown, TEXT, null)).toEqual(["volumeMl"]);
    expect(tickedKeys(shown, TEXT, { query: TEXT, exactConditions: "all" })).toEqual(["volumeMl", "materials"]);
    expect(tickedKeys(shown, TEXT, { query: TEXT, exactConditions: ["materials"] })).toEqual(["materials"]);
    expect(tickedKeys(shown, TEXT, { query: TEXT, exactConditions: undefined })).toEqual([]);
    // A search of another text says nothing of these ticks
    expect(tickedKeys(shown, TEXT, { query: "інший текст", exactConditions: undefined })).toEqual(["volumeMl"]);
    expect(heldKeys(response({ exact: null }))).toEqual([]);
    expect(heldKeys(response({}))).toEqual([]);
  });

  it("leave out a condition of a newer server this screen has no word for", () => {
    const newer = { key: "capacity" as ConditionKey, models: 3, isHeld: true };
    const shown = response({ exact: { ...answer(["volumeMl"]), conditions: [newer, ...answer(["volumeMl"]).conditions] } });
    expect(namedConditions(shown).map(({ key }) => key)).toEqual(["volumeMl", "materials"]);
    expect(heldKeys(shown)).toEqual(["volumeMl"]);
  });

  it("make the switch search again only when it changes the results shown", () => {
    expect(isSwitchFelt(response({ exact: answer([]) }), true)).toBe(true);
    expect(isSwitchFelt(response({ exact: answer(["volumeMl", "materials"]) }), true)).toBe(false);
    expect(isSwitchFelt(response({ exact: answer(["volumeMl"]) }), false)).toBe(true);
    expect(isSwitchFelt(response({ exact: { conditions: [], together: null, hidden: null } }), true)).toBe(false);
    expect(isSwitchFelt(response({ exact: null }), true)).toBe(false);
  });
});

describe("why exact matches hold nothing", () => {
  const issueOf = (fields: Partial<SearchResponse>, query = TEXT) => exactIssueOf(response({ exact: null, ...fields }), query);
  const isParseQuery = (value: boolean) => ({ isParseQuery: value }) as SearchResponse["settings"];

  it("is not told where the text names conditions, held or not: the ticks speak for themselves", () => {
    expect(issueOf({ exact: answer(["volumeMl"]) })).toBeNull();
    expect(issueOf({ exact: answer([]) })).toBeNull();
  });

  it("tells a text that could not be read, several products, no product and no condition apart", () => {
    expect(issueOf({ queryParse: { status: "unavailable", reason: "timed-out" } })).toBe("unread");
    expect(issueOf({ queryParse: parsed(2) })).toBe("several");
    expect(issueOf({ queryParse: parsed(0) }, "330 мл")).toBe("noProduct");
    expect(issueOf({ exact: { conditions: [], together: null, hidden: null } }, "кружка")).toBe("none");
  });

  it("tells a reading turned off from a search without text and from a text this search did not read", () => {
    expect(issueOf({ queryParse: null, settings: isParseQuery(false) })).toBe("off");
    expect(issueOf({ queryParse: null, settings: isParseQuery(false) }, "")).toBe("noText");
    // A code, or a photo with the lists of its text turned off
    expect(issueOf({ queryParse: null, settings: isParseQuery(true) }, "MO9618")).toBe("notRead");
  });
});
