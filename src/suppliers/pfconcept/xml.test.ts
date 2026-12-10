import { describe, expect, it } from "vitest";
import { FeedError } from "../errors.js";
import { leafTexts, parseFeed, plainOf } from "./xml.js";

const PATH = ["stockFeedRoot", "stockFeed", "models", "model"];

function feed(models: string, header = ' creationDateTime="2026-12-10T12:49:45.198" language="DE"'): string {
  return `<?xml version="1.0"?>\n<stockFeedRoot xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">\n`
    + `  <stockFeed${header}>\n    <models>${models}</models>\n  </stockFeed>\n</stockFeedRoot>\n`;
}

describe("parseFeed", () => {
  it("maps each record at the end of the path with its attributes, entities and nil elements, the header beside", () => {
    const xml = feed(`<model modelCode="100165"><description>Huggy &amp; co</description><items>`
      + `<item itemCode="10016500"><stockDirect>3013</stockDirect><stockDateNextPo xsi:nil="true"/></item>`
      + `</items></model>\n<model modelCode="A&amp;B"/>`);
    const { records, header } = parseFeed(xml, "stock", PATH, (element) => element);
    expect(header.stockFeed).toEqual({ creationDateTime: "2026-12-10T12:49:45.198", language: "DE" });
    expect(records.map((record) => record.attributes.modelCode)).toEqual(["100165", "A&B"]);
    const item = records[0]?.children[1]?.children[0];
    expect(item?.attributes).toEqual({ itemCode: "10016500" });
    expect(leafTexts(item)).toEqual({ stockDirect: "3013", stockDateNextPo: "" });
    expect(item?.children[1]?.attributes).toEqual({ "xsi:nil": "true" });
    expect(leafTexts(records[0])).toEqual({ description: "Huggy & co" });
  });

  it("keeps attributes and repeated names in the raw record", () => {
    const [raw] = parseFeed(feed(`<model modelCode="1"><scale><q>1</q></scale><scale><q>100</q></scale><empty/></model>`),
      "stock", PATH, plainOf).records;
    expect(raw).toEqual({ "@modelCode": "1", scale: [{ q: "1" }, { q: "100" }], empty: "" });
  });

  it("stops on a file cut short, so the rest is not marked inactive", () => {
    expect(() => parseFeed(feed("<model/>").replace(/<\/stockFeedRoot>\n$/, ""), "stock", PATH, plainOf))
      .toThrow(new FeedError("stock: the file does not end with </stockFeedRoot>, it was cut"));
  });

  it("stops on an encoding other than UTF-8, which the reader would garble", () => {
    expect(() => parseFeed(feed("<model/>").replace('<?xml version="1.0"?>', '<?xml version="1.0" encoding="ISO-8859-1"?>'), "stock", PATH, plainOf))
      .toThrow("stock: encoding ISO-8859-1, not UTF-8");
  });

  it("stops on a feed without records", () => {
    expect(() => parseFeed(feed(""), "stock", PATH, plainOf)).toThrow("stock: no <model> records");
  });

  it("stops on another shape rather than read it wrong", () => {
    expect(() => parseFeed(feed("<product/>"), "stock", PATH, plainOf)).toThrow("<product> among the <model> records");
    expect(() => parseFeed(feed("<model/>").replace("<models>", "<items>").replace("</models>", "</items>"), "stock", PATH, plainOf))
      .toThrow("<items> where <models> stands");
    expect(() => parseFeed(feed("text<model/>"), "stock", PATH, plainOf)).toThrow("text outside a record");
    expect(() => parseFeed(feed("<model a='1'/>"), "stock", PATH, plainOf)).toThrow("markup this reader does not know");
    expect(() => parseFeed(feed("<model><a></b></model>"), "stock", PATH, plainOf)).toThrow("</b> closes <a>");
  });
});
