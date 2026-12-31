import { afterEach, describe, expect, it, vi } from "vitest";
import { adapterFor, photoFetchFor } from "./registry.js";

// config.ts reads DATABASE_URL on import; the fetches need only required()
vi.mock("../config.js", () => {
  class ConfigError extends Error {}
  return {
    ConfigError,
    required: (name: string) => {
      const value = process.env[name];
      if (!value) throw new ConfigError(`${name} is not set`);
      return value;
    },
  };
});

describe("adapterFor", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  // The price the import writes: the card's percent, the code's one for a source not set up yet
  it("gives Axpol and Blue Collection the discount of their settings, and no discount to the others", () => {
    for (const name of ["AXPOL_LOGIN", "AXPOL_PASSWORD", "AXPOL_API_KEY", "BLUECOLLECTION_USERNAME", "BLUECOLLECTION_PASSWORD",
      "MIDOCEAN_API_KEY"]) vi.stubEnv(name, "x");
    const schedule = { isPaused: false, weekdays: [1], importHour: 1, discountPercent: 30 };
    expect(adapterFor("axpol", schedule).discountPercent).toBe(30);
    expect(adapterFor("axpol").discountPercent).toBe(25);
    expect(adapterFor("bluecollection", schedule).discountPercent).toBe(30);
    expect(adapterFor("bluecollection").discountPercent).toBe(45);
    expect(adapterFor("midocean", schedule).discountPercent).toBeUndefined();
  });

  // The addresses name the client, so they live in .env, not in the public repository
  it("takes the feeds of Macma and Easy Gifts from the environment, https only and without a login", () => {
    vi.stubEnv("MACMA_FEED_URL", "");
    expect(() => adapterFor("macma")).toThrow("MACMA_FEED_URL is not set");
    vi.stubEnv("MACMA_FEED_URL", "http://shop.example/import/macma/macma.xml");
    expect(() => adapterFor("macma")).toThrow("MACMA_FEED_URL must be an https address without a login");
    vi.stubEnv("EASYGIFTS_FEED_URL", "https://user:pass@shop.example/import/easygifts/easy.xml");
    expect(() => adapterFor("easygifts")).toThrow("EASYGIFTS_FEED_URL must be an https address without a login");
    vi.stubEnv("EASYGIFTS_FEED_URL", "shop.example/easy.xml");
    expect(() => adapterFor("easygifts")).toThrow("EASYGIFTS_FEED_URL is not a URL");
    vi.stubEnv("MACMA_FEED_URL", "https://shop.example/import/macma/macma.xml");
    vi.stubEnv("MACMA_STOCK_URL", "");
    expect(() => adapterFor("macma")).toThrow("MACMA_STOCK_URL is not set");
    vi.stubEnv("MACMA_STOCK_URL", "http://shop.example/import/macma/stock.xml");
    expect(() => adapterFor("macma")).toThrow("MACMA_STOCK_URL must be an https address without a login");
    vi.stubEnv("MACMA_STOCK_URL", "https://shop.example/import/macma/stock.xml");
    expect(adapterFor("macma").source.code).toBe("macma");
  });

  // The token is part of the feed addresses; away from the server the saved files need none
  it("builds Anda Present from its token, or from saved files without one", () => {
    vi.stubEnv("ANDA_FEED_DIR", "");
    vi.stubEnv("ANDA_FEED_TOKEN", "");
    expect(() => adapterFor("anda")).toThrow("ANDA_FEED_TOKEN is not set");
    vi.stubEnv("ANDA_FEED_TOKEN", "a/b");
    expect(() => adapterFor("anda")).toThrow("ANDA_FEED_TOKEN must be letters and digits only");
    vi.stubEnv("ANDA_FEED_TOKEN", "Tok3n");
    expect(adapterFor("anda").source).toEqual({ code: "anda", name: "Anda Present", kind: "supplier" });
    vi.stubEnv("ANDA_FEED_TOKEN", "");
    vi.stubEnv("ANDA_FEED_DIR", "/tmp/anda");
    expect(adapterFor("anda").source.code).toBe("anda");
  });

  // The token is in the file name of three feeds; the product feeds are public and need no variable
  it("builds PF Concept from its three token feeds, each PF Concept's own address", () => {
    const token = "fake_token_0000";
    vi.stubEnv("PFCONCEPT_PRICE_FEED_URL", `http://www.pfconcept.com/portal/datafeed/pricefeed_${token}_v3.xml`);
    vi.stubEnv("PFCONCEPT_PRINTPRICE_FEED_URL", `http://www.pfconcept.com/portal/datafeed/printpricefeed_${token}_v3.xml`);
    vi.stubEnv("PFCONCEPT_STOCK_FEED_URL", "");
    expect(() => adapterFor("pfconcept")).toThrow("PFCONCEPT_STOCK_FEED_URL is not set");
    vi.stubEnv("PFCONCEPT_STOCK_FEED_URL", `http://www.pfconcept.com/portal/datafeed/pricefeed_${token}_v3.xml`);
    expect(() => adapterFor("pfconcept")).toThrow("PFCONCEPT_STOCK_FEED_URL must be");
    vi.stubEnv("PFCONCEPT_STOCK_FEED_URL", `http://www.pfconcept.com/portal/datafeed/stockfeed_${token}_v3.xml`);
    expect(adapterFor("pfconcept").source).toEqual({ code: "pfconcept", name: "PF Concept", kind: "supplier" });
  });

  // The key is sent in the address of every file, so a value that is not 16 letters and digits stops the run
  it("builds Stricker from its access key", () => {
    vi.stubEnv("STRICKER_ACCESS_KEY", "");
    expect(() => adapterFor("stricker")).toThrow("STRICKER_ACCESS_KEY is not set");
    vi.stubEnv("STRICKER_ACCESS_KEY", "FakeKey00000001&data=orders");
    expect(() => adapterFor("stricker")).toThrow("STRICKER_ACCESS_KEY must be the 16 letters and digits Stricker gave");
    vi.stubEnv("STRICKER_ACCESS_KEY", "FakeKey000000001");
    expect(adapterFor("stricker").source).toEqual({ code: "stricker", name: "Stricker", kind: "supplier" });
  });
});

describe("photoFetchFor", () => {
  const NO_COMPETITORS = new Map();

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reads Macma and Easy Gifts out of their archives", () => {
    vi.stubEnv("EASYGIFTS_IMAGES_URL", "");
    expect(photoFetchFor("macma", [], NO_COMPETITORS)).toBeTypeOf("function");
    expect(photoFetchFor("easygifts", [], NO_COMPETITORS)).toBeTypeOf("function");
  });

  it("reads Easy Gifts' image server with its login, scrubbed from the run's messages", () => {
    vi.stubEnv("EASYGIFTS_IMAGES_URL", "https://user:pass@interface.easygifts.de/images/");
    const secrets: string[] = [];
    expect(photoFetchFor("easygifts", secrets, NO_COMPETITORS)).toBeTypeOf("function");
    expect(secrets).toEqual(["pass", Buffer.from("user:pass").toString("base64")]);
    vi.stubEnv("EASYGIFTS_IMAGES_URL", "https://user:pass@evil.example/images/");
    expect(() => photoFetchFor("easygifts", [], NO_COMPETITORS)).toThrow("EASYGIFTS_IMAGES_URL must be");
  });

  it("leaves a public CDN to the plain request", () => {
    for (const code of ["axpol", "midocean", "inspirion", "bluecollection", "anda", "pfconcept", "stricker"]) {
      expect(photoFetchFor(code, [], NO_COMPETITORS)).toBeUndefined();
    }
  });

  it("needs Makito's keys, and takes them without a login", () => {
    vi.stubEnv("MAKITO_CLIENT_ID", "");
    vi.stubEnv("MAKITO_CLIENT_SECRET", "");
    expect(() => photoFetchFor("makito", [], NO_COMPETITORS)).toThrow("MAKITO_CLIENT_ID is not set");
    vi.stubEnv("MAKITO_CLIENT_ID", "client");
    vi.stubEnv("MAKITO_CLIENT_SECRET", "secret");
    const secrets: string[] = [];
    expect(photoFetchFor("makito", secrets, NO_COMPETITORS)).toBeTypeOf("function");
    // Scrubbed from every message of the run from then on
    expect(secrets).toEqual(["client", "secret"]);
  });

  it("reads a competitor's photos through the collection service, which it needs set up", () => {
    vi.stubEnv("SCRAPER_API_URL", "https://scraper.example");
    vi.stubEnv("SCRAPER_API_KEY", "key-of-the-service");
    const settings = { photoHosts: "img.example.com", isImportOn: false, isNightlyEmbedOn: false, isInDatabase: true };
    const competitors = new Map([
      ["competitor-a", { ...settings, serviceSource: "shop-a" }], ["competitor-b", { ...settings, serviceSource: null }],
    ] as const);
    const secrets: string[] = [];
    expect(photoFetchFor("competitor-a", secrets, competitors)).toBeTypeOf("function");
    expect(secrets).toEqual(["key-of-the-service"]);
    expect(() => photoFetchFor("competitor-b", [], competitors)).toThrow("competitor-b has no source name of the collection service");
    vi.stubEnv("SCRAPER_API_KEY", "");
    expect(() => photoFetchFor("competitor-a", [], competitors)).toThrow("SCRAPER_API_KEY is not set");
    vi.stubEnv("SCRAPER_API_URL", "");
    expect(() => photoFetchFor("competitor-a", [], competitors)).toThrow("SCRAPER_API_URL is not set");
  });
});
