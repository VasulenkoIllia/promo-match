import { describe, expect, it } from "vitest";
import { en } from "@/i18n/en";
import { uk } from "@/i18n/uk";

// Every language of the screen's own strings, against Ukrainian, the default and fallback: a key missing in one would
// show its Ukrainian on an English screen, the mix the client complained about (2026-12-08)
const RESOURCES: Record<string, object> = { uk, en };

const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/;
// A variable with its format: {{count}} where Ukrainian has {{count, number}} would leave the number ungrouped
const VARIABLE = /\{\{([^}]*)\}\}/g;
const CYRILLIC = /[Ѐ-ӿ]/;

function leaves(tree: object, prefix = ""): [string, string][] {
  return Object.entries(tree).flatMap(([key, value]): [string, string][] => (typeof value === "string"
    ? [[`${prefix}${key}`, value]]
    : leaves(value as object, `${prefix}${key}.`)));
}

// Base key → its plural forms (none for a key without plurals) and the variables its strings use
function shape(tree: object): Map<string, { forms: Set<string>; variables: Set<string> }> {
  const byBase = new Map<string, { forms: Set<string>; variables: Set<string> }>();
  for (const [key, value] of leaves(tree)) {
    const form = PLURAL_SUFFIX.exec(key)?.[1];
    const base = form ? key.slice(0, -(form.length + 1)) : key;
    const entry = byBase.get(base) ?? { forms: new Set(), variables: new Set() };
    if (form) entry.forms.add(form);
    for (const match of value.matchAll(VARIABLE)) entry.variables.add(match[1].replace(/\s+/g, ""));
    byBase.set(base, entry);
  }
  return byBase;
}

const ukShape = shape(uk);

describe("the screen's strings", () => {
  for (const [language, tree] of Object.entries(RESOURCES)) {
    describe(language, () => {
      const own = shape(tree);
      const categories = new Intl.PluralRules(language).resolvedOptions().pluralCategories;

      it("has every key of Ukrainian and no other", () => {
        expect([...own.keys()].sort()).toEqual([...ukShape.keys()].sort());
      });

      it("has the plural forms of its language where Ukrainian has plurals, and none elsewhere", () => {
        for (const [key, { forms }] of own) {
          const isPlural = Boolean(ukShape.get(key)?.forms.size);
          expect([key, [...forms].sort()]).toEqual([key, isPlural ? [...categories].sort() : []]);
        }
      });

      it("uses the same variables as Ukrainian", () => {
        for (const [key, { variables }] of own) {
          expect([key, [...variables].sort()]).toEqual([key, [...(ukShape.get(key)?.variables ?? [])].sort()]);
        }
      });

      it("has no long dashes", () => {
        for (const [key, value] of leaves(tree)) expect([key, /[—–]/.test(value)]).toEqual([key, false]);
      });

      if (language !== "uk") {
        it("has no Cyrillic", () => {
          for (const [key, value] of leaves(tree)) expect([key, CYRILLIC.test(value)]).toEqual([key, false]);
        });
      }
    });
  }
});
