// The XML feeds of PF Concept (docs/integrations.md, «PF Concept XML»): a declaration, a root, then one element per
// level down to the records (productfeed/models/model, decoCharges/decoCharge), attributes in double quotes (modelCode,
// itemCode, decoPriceFromQty, xsi:nil), the five XML entities, no CDATA, comments or DTD (every feed of 2026-12-10).
// The reader of Anda Present takes no attributes, so this one is its own. Each record is mapped as soon as it closes,
// so the tree of the 107 MB product feed never lives whole in memory. Pure.
import { decodeXmlEntities, shapeError } from "../anda/xml.js";
import { FeedError } from "../errors.js";

export interface XmlElement {
  name: string;
  // By name, entities decoded; xsi:nil="true" is one of them, its element has no text
  attributes: Record<string, string>;
  // The element's own text, entities decoded. An element of elements keeps the whitespace between them here; the
  // readers take text only from elements without children.
  text: string;
  children: XmlElement[];
}

export interface ParsedFeed<T> {
  records: T[];
  // The attributes of the elements above the records, by element name: productfeed's language and creationDateTime
  header: Record<string, Record<string, string>>;
}

const DECLARATION = /^\uFEFF?\s*<\?xml[^?]*\?>/;
// The files are read as UTF-8 (./api.ts), the declared default; another declared encoding would garble the umlauts
const DECLARED_ENCODING = /^\uFEFF?\s*<\?xml[^?]*\bencoding="([^"]*)"/;
const UTF8 = "utf-8";
const NAME = "[A-Za-z_][\\w.:-]*";
// An end tag, a start or empty tag with its attributes, or text. Built anew for each file: a sticky regex keeps its
// position between calls.
const TOKEN_SOURCE = `</(${NAME})\\s*>|<(${NAME})((?:\\s+${NAME}="[^"<]*")*)\\s*(/?)>|([^<]+)`;
const ATTRIBUTE_SOURCE = `(${NAME})="([^"<]*)"`;
// The deepest record of 2026-12-10 is 9 levels (printprice: logoSizes ... decoPrices); far deeper is another shape
const MAX_DEPTH = 32;

// fromEntries defines each name as an own property, so an attribute named __proto__ is a key like any other
function attributesOf(text: string): Record<string, string> {
  return Object.fromEntries([...text.matchAll(new RegExp(ATTRIBUTE_SOURCE, "g"))]
    .map(([, name = "", value = ""]) => [name, decodeXmlEntities(value)]));
}

// Every record at the end of path (root first, the record's own name last), mapped as it closes. The elements above
// the records must be those of the path. A file without its closing root tag was cut on the way, and one without
// records is no feed: either stops the import, which would otherwise mark the rest inactive.
export function parseFeed<T>(xml: string, feed: string, path: readonly string[], map: (element: XmlElement) => T): ParsedFeed<T> {
  const root = path[0] ?? "";
  const recordDepth = path.length - 1;
  const encoding = DECLARED_ENCODING.exec(xml)?.[1];
  if (encoding && encoding.toLowerCase() !== UTF8) throw new FeedError(`${feed}: encoding ${encoding}, not UTF-8`);
  const body = xml.replace(DECLARATION, "");
  if (!new RegExp(`</${root}\\s*>\\s*$`).test(body)) throw new FeedError(`${feed}: the file does not end with </${root}>, it was cut`);
  const token = new RegExp(TOKEN_SOURCE, "y");
  const records: T[] = [];
  const header: Record<string, Record<string, string>> = {};
  // Every open element by name; the nodes only of those inside a record, nodes[i] at depth recordDepth + i
  const open: string[] = [];
  const nodes: XmlElement[] = [];
  while (token.lastIndex < body.length) {
    const index = token.lastIndex;
    const match = token.exec(body);
    if (!match) throw shapeError(feed, body, index, "markup this reader does not know");
    const [, endName, startName, attributeText = "", selfClosing, text] = match;
    if (text !== undefined) {
      const node = nodes.at(-1);
      if (node) node.text += decodeXmlEntities(text);
      else if (text.trim()) throw shapeError(feed, body, index, "text outside a record");
      continue;
    }
    if (startName !== undefined) {
      const depth = open.length;
      if (depth >= MAX_DEPTH) throw shapeError(feed, body, index, `elements nested over ${MAX_DEPTH} deep`);
      const attributes = attributesOf(attributeText);
      if (depth < recordDepth) {
        if (startName !== path[depth]) throw shapeError(feed, body, index, `<${startName}> where <${path[depth] ?? ""}> stands`);
        header[startName] = attributes;
      } else {
        if (depth === recordDepth && startName !== path[recordDepth]) {
          throw shapeError(feed, body, index, `<${startName}> among the <${path[recordDepth] ?? ""}> records`);
        }
        const opened: XmlElement = { name: startName, attributes, text: "", children: [] };
        nodes.at(-1)?.children.push(opened);
        nodes.push(opened);
      }
      open.push(startName);
      if (!selfClosing) continue;
    } else if (open.at(-1) !== endName) {
      throw shapeError(feed, body, index, `</${endName ?? ""}> closes <${open.at(-1) ?? "nothing"}>`);
    }
    const depth = open.length - 1;
    open.pop();
    if (depth < recordDepth) continue;
    const closed = nodes.pop();
    if (closed && depth === recordDepth) records.push(map(closed));
  }
  if (open.length) throw new FeedError(`${feed}: ${open.length} elements left open`);
  if (!records.length) throw new FeedError(`${feed}: no <${path[recordDepth] ?? ""}> records`);
  return { records, header };
}

// The child, text and list helpers are the Anda reader's (child, textOf, listOf), which take these elements too.
// The children without children of their own by name, the first of a repeated name: <size>, <material>...
export function leafTexts(element: XmlElement | undefined): Record<string, string> {
  const result = new Map<string, string>();
  for (const each of element?.children ?? []) if (!each.children.length && !result.has(each.name)) result.set(each.name, each.text);
  return Object.fromEntries(result);
}

// The element as JSON for raw_record: attributes as "@name", an element of text only is its text, a repeated name
// becomes an array, an empty element "". Collected in a Map, so a name __proto__ is a key like any other.
export function plainOf(element: XmlElement): unknown {
  const attributes = Object.entries(element.attributes);
  if (!element.children.length && !attributes.length) return element.text;
  const result = new Map<string, unknown>(attributes.map(([name, value]) => [`@${name}`, value]));
  if (!element.children.length && element.text) result.set("#text", element.text);
  for (const each of element.children) {
    const value = plainOf(each);
    const existing = result.get(each.name);
    // A child is never an array itself, so an array here is a name met before
    if (existing === undefined) result.set(each.name, value);
    else if (Array.isArray(existing)) existing.push(value);
    else result.set(each.name, [existing, value]);
  }
  return Object.fromEntries(result);
}
