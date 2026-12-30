// Product texts as the screen shows them (owner's decision 2026-12-08, docs/decisions.md): German where the source gives
// it, English otherwise, the same whatever language the interface is in. Only the screen reads them so: the search
// vectors, the shared-category mapping (category->'en'), the colour groups (src/search/colors.ts) and the AI checks keep
// to English.
import { Prisma } from "../generated/prisma/client.js";

// In the order they are taken: Makito alone gives no German (es, en, fr), a competitor's site writes German only
export const SHOWN_LANGUAGES = ["de", "en"] as const;
export type TextLanguage = (typeof SHOWN_LANGUAGES)[number];

// The jsonb columns of texts by language the screen reads, by their alias in the queries: names fixed at compile time,
// so the raw SQL below never carries an outside value
type TextColumn = "m.name" | "m.description" | "m.material" | "v.color" | "c.name" | "o.name";

// The language the label falls back to when a column has none of them
const FALLBACK = SHOWN_LANGUAGES.at(-1) ?? "en";

// Whether a column has a text or a path of a language: a JSON null is none
const hasText = (column: string, language: TextLanguage) => `${column}->>'${language}' IS NOT NULL`;
const hasPath = (column: string, language: TextLanguage) => `jsonb_typeof(${column}->'${language}') = 'array'`;

// A text: name, description, material, colour
export function shownText(column: TextColumn): Prisma.Sql {
  return Prisma.raw(`coalesce(${SHOWN_LANGUAGES.map((language) => `${column}->>'${language}'`).join(", ")})`);
}

// The supplier's own category path, a jsonb array
export function shownPath(column: "m.category"): Prisma.Sql {
  const paths = SHOWN_LANGUAGES.map((language) => `CASE WHEN ${hasPath(column, language)} THEN ${column}->'${language}' END`);
  return Prisma.raw(`coalesce(${paths.join(", ")})`);
}

function languageOf(has: (language: TextLanguage) => string): Prisma.Sql {
  const cases = SHOWN_LANGUAGES.map((language) => `WHEN ${has(language)} THEN '${language}'`);
  return Prisma.raw(`CASE ${cases.join(" ")} ELSE '${FALLBACK}' END`);
}

// The language of the name shown, for the screen's lang attribute; it stands for the description and the material,
// which come in its language as a rule
export function shownLanguage(column: "m.name"): Prisma.Sql {
  return languageOf((language) => hasText(column, language));
}

// The language of the path shown: several suppliers give it in English only beside a German name
export function shownPathLanguage(column: "m.category"): Prisma.Sql {
  return languageOf((language) => hasPath(column, language));
}
