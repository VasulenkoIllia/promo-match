import { describe, expect, it } from "vitest";
import { suppliersParamsOf, type SuppliersView, suppliersViewOf } from "./suppliers-view";

const viewOf = (query: string) => suppliersViewOf(new URLSearchParams(query));

describe("suppliersViewOf", () => {
  it("opens the suppliers for an address with no tab, an unknown one, or a competitor without its tab", () => {
    const suppliers = { tab: "suppliers", competitor: null };
    expect(viewOf("")).toEqual(suppliers);
    expect(viewOf("tab=stock")).toEqual(suppliers);
    expect(viewOf("competitor=competitor-a")).toEqual(suppliers);
  });

  it("opens the competitors, with the panel of the one named", () => {
    expect(viewOf("tab=competitors")).toEqual({ tab: "competitors", competitor: null });
    expect(viewOf("tab=competitors&competitor=")).toEqual({ tab: "competitors", competitor: null });
    expect(viewOf("tab=competitors&competitor=competitor-a")).toEqual({ tab: "competitors", competitor: "competitor-a" });
  });
});

describe("suppliersParamsOf", () => {
  it("writes the address the view is read back from, a plain one for the suppliers", () => {
    const views: SuppliersView[] = [
      { tab: "suppliers", competitor: null }, { tab: "competitors", competitor: null }, { tab: "competitors", competitor: "competitor-a" },
    ];
    for (const view of views) expect(suppliersViewOf(suppliersParamsOf(view))).toEqual(view);
    expect(suppliersParamsOf({ tab: "suppliers", competitor: null }).toString()).toBe("");
  });
});
