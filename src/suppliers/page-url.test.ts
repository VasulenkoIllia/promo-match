import { describe, expect, it } from "vitest";
import { supplierPageUrl } from "./page-url.js";

const model = (code: string, externalId: string | null = null) => ({ code, externalId });

describe("supplierPageUrl", () => {
  it.each([
    ["V2233-03", "https://axpol.com/de/search/v2233-03.html"],
    ["P762.649", "https://axpol.com/de/search/p762649.html"],
    ["T9703.001.XS", "https://axpol.com/de/search/t9703001xs.html"],
    ["V2389/A-11", "https://axpol.com/de/search/v2389a-11.html"],
  ])("takes the dots and slashes out of the Axpol code %s on the German site", (sku, url) => {
    expect(supplierPageUrl("axpol", model("V2233"), { sku, externalId: null })).toBe(url);
  });

  it("names a Midocean page by the code and variant_id", () => {
    expect(supplierPageUrl("midocean", model("MO9268"), { sku: "MO9268-37", externalId: "10208918" }))
      .toBe("https://www.midocean.com/germany/de/eur/mo9268-37-zid10208918");
  });

  it("has no Midocean page without a variant_id", () => {
    expect(supplierPageUrl("midocean", model("MO9268"), { sku: "MO9268-37", externalId: null })).toBeNull();
  });

  it("sends to the Makito eu search by the model's code, not the variant's", () => {
    expect(supplierPageUrl("makito", model("21008", "21008"), { sku: "21008000000", externalId: null }))
      .toBe("https://www.makito.eu/de/catalogsearch/result/?q=21008");
  });

  it("searches a four-digit Makito code by its ERP number, which the code alone finds inside longer ones", () => {
    expect(supplierPageUrl("makito", model("1011", "11011"), { sku: "11011006000", externalId: null }))
      .toBe("https://www.makito.eu/de/catalogsearch/result/?q=11011");
  });

  it.each([
    ["2008C", "12008C"],
    ["1011", null],
    ["1011", "21011"],
  ])("keeps the Makito code %s with the ERP number %s of another form", (code, externalId) => {
    expect(supplierPageUrl("makito", model(code, externalId), { sku: "1", externalId: null }))
      .toBe(`https://www.makito.eu/de/catalogsearch/result/?q=${code}`);
  });

  it("names an Inspirion page by the variant's article", () => {
    expect(supplierPageUrl("inspirion", model("3331809"), { sku: "56-0603190", externalId: null }))
      .toBe("https://www.inspirion.eu/de-de/product/56-0603190");
  });

  it.each([
    ["anda", "AP4729", "AP4729-06_L", "https://andapresent.com/de/de/products/AP4729-06_L"],
    ["bluecollection", "16225", "16225-02", "https://bluecollection.gifts/de/16225-02.html"],
    ["bluecollection", "29117", "29117", "https://bluecollection.gifts/de/29117.html"],
  ])("names a %s page by the variant's code", (source, code, sku, url) => {
    expect(supplierPageUrl(source, model(code), { sku, externalId: null })).toBe(url);
  });

  it.each([
    ["macma", "14469", "1446903", "https://macma.de/search.php?dosearch=1&query=1446903"],
    ["easygifts", "3330", "333005", "https://easygifts.de/search.php?dosearch=1&query=333005"],
    ["pfconcept", "R6634", "R66344K4", "https://www.pfconcept.com/de_de/catalogsearch/result/?q=R66344K4"],
    // The model's code: the page shows every colour and size
    ["stricker", "99157", "99157-105", "https://www.stricker-europe.com/de/katalog/?q=99157"],
  ])("sends to the %s search by the variant's code", (source, code, sku, url) => {
    expect(supplierPageUrl(source, model(code), { sku, externalId: null })).toBe(url);
  });

  it.each(["competitor", "unknown"])("has no page for %s, a source without a rule", (source) => {
    expect(supplierPageUrl(source, model("A1", "1"), { sku: "A1", externalId: "1" })).toBeNull();
  });

  it("escapes what a feed puts in a code", () => {
    expect(supplierPageUrl("axpol", model("A B"), { sku: "A B?x", externalId: null })).toBe("https://axpol.com/de/search/a%20b%3Fx.html");
    expect(supplierPageUrl("makito", model("1/2&x"), { sku: "1", externalId: null }))
      .toBe("https://www.makito.eu/de/catalogsearch/result/?q=1%2F2%26x");
    expect(supplierPageUrl("macma", model("1"), { sku: "1&a=b#c", externalId: null }))
      .toBe("https://macma.de/search.php?dosearch=1&query=1%26a%3Db%23c");
  });
});
