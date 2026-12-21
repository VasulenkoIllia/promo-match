import { describe, expect, it } from "vitest";
import { dimensionsOf, isoLaunchDate, normalizePfconcept, PHOTO_BASE, type PfconceptFeeds } from "./normalize.js";
import { FEED_PATHS, germanOf, pricesOf, printCodeOf, productOf, stockOf } from "./records.js";
import { parseFeed, type XmlElement } from "./xml.js";

function records<T>(path: readonly string[], body: string, map: (element: XmlElement) => T): T[] {
  const [root = "", ...rest] = path;
  const open = rest.slice(0, -1).map((name) => `<${name}>`).join("");
  const close = rest.slice(0, -1).reverse().map((name) => `</${name}>`).join("");
  return parseFeed(`<${root}>${open}${body}${close}</${root}>`, "test", path, map).records;
}

function item(code: string, color: string, extra = ""): string {
  return `<item itemCode="${code}"><size/><gender>Male</gender>`
    + "<measurements><weightGr>234</weightGr><grammage>200 g/m2</grammage><heightCm>18</heightCm><widthCm>12</widthCm>"
    + "<diameterCm>8</diameterCm><SizeCombined></SizeCombined></measurements>"
    + "<decorationSettings><decoDefault><method>Padprint</method><impSizeDefaultMm>40 x 35 mm</impSizeDefaultMm></decoDefault>"
    + "<packaging><decoPackaging>12 / Egg crate</decoPackaging></packaging></decorationSettings>"
    + "<countryOfOrigin>PRC</countryOfOrigin><brand>Unbranded</brand>"
    + "<categoryData><groupCode>mc4</groupCode><groupDesc>Drinkware</groupDesc><catCode>sc235</catCode><catDesc>Insulated Mugs</catDesc></categoryData>"
    + `<colors><color colorCode="${color.toUpperCase()}"><colorDesc>${color}</colorDesc><baseColor>Grey</baseColor><hexColor>9E9D9D</hexColor></color></colors>`
    + "<material>Stainless Steel, Plastic</material><simpleMaterial>Stainless Steel</simpleMaterial><eanCode>8713159161516</eanCode>"
    + `<launchDate>01-05-2015</launchDate><imageData><imageLogoY1>${code}_F1_SP_Y1.jpg</imageLogoY1><imageMain>${code}.jpg</imageMain>`
    + `<imageFront>${code}_F1 - Copy.jpg, ${code}_F2.jpg</imageFront><imageBack>../x.jpg</imageBack><imageExtra1/></imageData>`
    + `<themes><theme>Sale</theme></themes><isDiscontinued>${extra === "discontinued" ? "true" : "false"}</isDiscontinued></item>`;
}

const PRODUCTS = `<model modelCode="100296"><description>Sanibel 400 ml insulated mug</description><extDesc>Double wall &amp; lid.</extDesc>`
  + `<keywords>Mug, Mugs,</keywords><attributes><attribute code="pa_capacityMilliliters"><attributeSetting>400</attributeSetting></attribute>`
  + `<attribute code="pa_dishwasherSafe"><attributeSetting>No</attributeSetting></attribute></attributes>`
  + `<items>${item("10029602", "Grey")}${item("10029601", "Silver", "discontinued")}</items></model>`
  + `<model modelCode="999"><description>Empty</description><items/></model>`;

const GERMAN = `<model modelCode="100296"><description>Sanibel 400 ml Isolierbecher</description><extDesc>Doppelwand.</extDesc><items>`
  + `<item itemCode="10029601"><material>Edelstahl, Kunststoff</material><categoryData><groupDesc>Trinkgefäße</groupDesc>`
  + `<catDesc>Isolierte Becher</catDesc></categoryData><colors><color colorCode="SILVER"><colorDesc>silber</colorDesc></color></colors></item>`
  + `</items></model>`;

const PRICES = `<model modelcode="100296"><items>`
  + `<item itemcode="10029601"><currency>eur</currency><clearance>C</clearance><decoCharge>PAD04,LASR01</decoCharge><minDecoQty>50</minDecoQty>`
  + `<scales><scale><priceBar>1</priceBar><nettPrice>1.39</nettPrice><type>N</type><industryCol>5.94</industryCol></scale></scales>`
  + `<promotion><startDate>2026-10-16</startDate><endDate>2049-12-31</endDate><scales><scale><priceBar>1</priceBar>`
  + `<standardPrice>3.24</standardPrice></scale></scales></promotion></item>`
  + `<item itemcode="55555555"><currency>eur</currency><scales/></item></items></model>`;

const STOCK = `<model modelCode="100296"><items><item itemCode="10029601"><stockDirect>12</stockDirect><stockNextPo>0</stockNextPo>`
  + `<stockDateNextPo xsi:nil="true"/><StockFuture>0</StockFuture><stockLocation>UK</stockLocation></item></items></model>`;

const PRINT = `<decoCharge><printCode>PAD04</printCode><impMethod>Tampondruck</impMethod></decoCharge>`
  + `<decoCharge><printCode>LASR01</printCode><impMethod>Laser engraving round 360 1</impMethod></decoCharge>`;

function feeds(): PfconceptFeeds {
  return {
    products: records(FEED_PATHS.products, PRODUCTS, productOf),
    productsDe: records(FEED_PATHS.products, GERMAN, germanOf),
    prices: records(FEED_PATHS.prices, PRICES, pricesOf).flat(),
    stock: records(FEED_PATHS.stock, STOCK, stockOf).flat(),
    printCodes: records(FEED_PATHS.printPrices, PRINT, printCodeOf),
    stockUpdatedAt: "2026-12-10T11:49:52.000Z",
    today: "2026-12-10",
  };
}

describe("normalizePfconcept", () => {
  it("builds a model from its first item by code, with the German texts beside the English ones", () => {
    const snapshot = normalizePfconcept(feeds());
    expect(snapshot.models.map((model) => model.code)).toEqual(["100296"]);
    const [model] = snapshot.models;
    expect(model).toMatchObject({
      name: { en: "Sanibel 400 ml insulated mug", de: "Sanibel 400 ml Isolierbecher" },
      description: { en: "Double wall & lid.", de: "Doppelwand." },
      category: { en: ["Drinkware", "Insulated Mugs"], de: ["Trinkgefäße", "Isolierte Becher"] }, categoryCode: "sc235",
      material: { en: "Stainless Steel, Plastic", de: "Edelstahl, Kunststoff" }, brand: null, dimensions: "12 x 18 x Ø 8 cm",
      specFields: { volume: "400 ml", texts: [], gsm: "200 g/m2" }, weightGrams: "234", countryOfOrigin: "PRC",
      printTechniques: ["laser", "pad", "wrap"],
      attributes: { keywords: "Mug, Mugs,", attributes: { pa_dishwasherSafe: "No" } },
    });
    expect(model?.variants.map((variant) => variant.sku)).toEqual(["10029601", "10029602"]);
    expect(snapshot.techniques).toEqual([
      { code: "LASR01", name: { de: "Laser engraving round 360 1" } }, { code: "PAD04", name: { de: "Tampondruck" } },
    ]);
  });

  it("joins prices, offer, stock and print codes by the item's code and marks a discontinued item", () => {
    const variant = normalizePfconcept(feeds()).models[0]?.variants[0];
    expect(variant).toMatchObject({
      sku: "10029601", ean: "8713159161516", color: { en: "Silver", de: "silber" }, colorCode: "SILVER", colorGroup: "Grey",
      size: null, status: "discontinued", offer: "sale",
      printing: { default: { method: "Padprint", impSizeDefaultMm: "40 x 35 mm" }, codes: ["PAD04", "LASR01"], minQuantity: 50 },
      stock: { inStock: 12, arrivals: [], sourceUpdatedAt: "2026-12-10T11:49:52.000Z" },
    });
    expect(variant?.prices.map((price) => `${price.kind} ${price.amount}${price.isPrimary ? " primary" : ""}`))
      .toEqual(["net 1.39 primary", "regular 3.24", "catalog 5.94"]);
    expect(variant?.attributes).toMatchObject({
      gender: "Male", simpleMaterial: "Stainless Steel", launchDate: "2015-01-05", stockLocation: "UK",
      promotion: { startDate: "2026-10-16", endDate: "2049-12-31" }, packaging: { decoPackaging: "12 / Egg crate" },
      colors: [{ code: "SILVER", base: "Grey", hex: "9E9D9D" }], themes: ["Sale"],
    });
  });

  it("orders a variant's photos product first, sample logo last, splits two names and counts a name that does not read", () => {
    const snapshot = normalizePfconcept(feeds());
    const photos = snapshot.models[0]?.photos.filter((photo) => photo.variantLinks.some((link) => link.sku === "10029601"));
    expect(photos?.map((photo) => [photo.url.slice(PHOTO_BASE.length), photo.kind])).toEqual([
      ["10029601.jpg", "imageMain"], ["10029601_F1%20-%20Copy.jpg", "imageFront"], ["10029601_F2.jpg", "imageFront"],
      ["10029601_F1_SP_Y1.jpg", "imageLogoY1"],
    ]);
    expect(snapshot.checks["photo file names that do not read"]).toBe(2);
  });

  it("counts what does not join: a model without items, a price without a product, an item without German texts", () => {
    const { checks, fetched } = normalizePfconcept(feeds());
    expect(checks).toMatchObject({
      "models without items": 1, "price codes without a product": 1, "variants without a price": 1, "variants without stock": 1,
      "variants without print codes": 1, "variants without a German colour": 1, "discontinued variants": 1,
    });
    expect(fetched).toMatchObject({ "products en": 2, items: 2, prices: 2, stock: 1, "print prices": 2, models: 1 });
  });
});

describe("normalizePfconcept on a feed that changed its shape", () => {
  it("stops before writing when most variants find no price or stock, rather than deactivate them", () => {
    const items = Array.from({ length: 30 }, (_, index) => item(`1002960${String(index).padStart(2, "0")}`, "Grey")).join("");
    const products = records(FEED_PATHS.products, `<model modelCode="100296"><description>Mug</description><items>${items}</items></model>`, productOf);
    expect(() => normalizePfconcept({ ...feeds(), products, prices: [], stock: [] }))
      .toThrow("pfconcept: 30 of 30 variants without a price, a feed changed its shape or was cut");
  });

  it("counts a discontinued mark other than true or false and reads it as not discontinued", () => {
    const products = records(FEED_PATHS.products, PRODUCTS.replace("<isDiscontinued>false</isDiscontinued>", "<isDiscontinued>1</isDiscontinued>"), productOf);
    const snapshot = normalizePfconcept({ ...feeds(), products });
    expect(snapshot.models[0]?.variants.find((variant) => variant.sku === "10029602")?.status).toBeNull();
    expect(snapshot.checks["discontinued marks other than true or false"]).toBe(1);
  });
});

describe("dimensionsOf and isoLaunchDate", () => {
  it("takes the combined size, else the sides and the diameter it gives", () => {
    expect(dimensionsOf({ SizeCombined: "150 x 120 cm", lengthCm: "150" })).toBe("150 x 120 cm");
    expect(dimensionsOf({ lengthCm: "25,7", diameterCm: "6,7" })).toBe("25,7 x Ø 6,7 cm");
    expect(dimensionsOf({ weightGr: "10" })).toBeNull();
  });

  it("reads PF Concept's MM-DD-YYYY", () => {
    expect(isoLaunchDate("04-16-2019")).toBe("2019-04-16");
    expect(isoLaunchDate("2019-04-16")).toBeNull();
    expect(isoLaunchDate("16-04-2019")).toBeNull();
  });
});
