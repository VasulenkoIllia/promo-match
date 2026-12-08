import { describe, expect, it } from "vitest";
import { SHOWN_LANGUAGES, shownLanguage, shownPath, shownPathLanguage, shownText } from "./shown-texts.js";

describe("the product texts the screen shows (owner's decision 2026-12-08)", () => {
  it("takes German first and English where the source gives no German", () => {
    expect(SHOWN_LANGUAGES).toEqual(["de", "en"]);
    expect(shownText("m.name").sql).toBe("coalesce(m.name->>'de', m.name->>'en')");
    expect(shownText("v.color").sql).toBe("coalesce(v.color->>'de', v.color->>'en')");
    expect(shownPath("m.category").sql).toBe("coalesce(CASE WHEN jsonb_typeof(m.category->'de') = 'array' THEN m.category->'de' END, "
      + "CASE WHEN jsonb_typeof(m.category->'en') = 'array' THEN m.category->'en' END)");
  });

  it("names the language of the name and of the path shown, for the screen's lang attribute", () => {
    expect(shownLanguage("m.name").sql)
      .toBe("CASE WHEN m.name->>'de' IS NOT NULL THEN 'de' WHEN m.name->>'en' IS NOT NULL THEN 'en' ELSE 'en' END");
    expect(shownPathLanguage("m.category").sql).toBe("CASE WHEN jsonb_typeof(m.category->'de') = 'array' THEN 'de' "
      + "WHEN jsonb_typeof(m.category->'en') = 'array' THEN 'en' ELSE 'en' END");
  });
});
