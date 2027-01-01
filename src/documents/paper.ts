// What the PDFs of all the documents of an order share (docs/integrations.md, «Документи»): A4 upright, its fonts, the head
// with the client and the details, the rows of a table, the sum, the closing lines, and the footer with our details and the
// number of the page. A plain look until the client's design (step 8 of stage 10).
import path from "node:path";
import PDFDocument from "pdfkit";
import { addressLines, footerColumns, greeting, moneyText, percentText, REGARDS, senderLine } from "./german.js";
import type { Recipient, Seller } from "./parties.js";

export type Doc = InstanceType<typeof PDFDocument>;

// The same folder from src/ and from dist/; the Dockerfile copies it beside dist
const FONTS = path.join(import.meta.dirname, "../../assets/fonts");
export const TEXT = "text";
export const BOLD = "bold";

// Points, 72 to an inch
export const LEFT = 54;
export const TOP = 48;
// Holds the footer
const BOTTOM = 104;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
export const WIDTH = PAGE_WIDTH - 2 * LEFT;
const RIGHT = LEFT + WIDTH;
export const LAST_Y = PAGE_HEIGHT - BOTTOM;

export const SIZE = { small: 7, foot: 7.5, note: 8, text: 9.5, product: 11, number: 12, title: 15 } as const;
export const GREY = "#666666";
export const BLACK = "#000000";
const BAND = "#ebebeb";

const ADDRESS_Y = 112;
const DETAILS_X = 330;
const PORTRAIT = 54;
export const GAP = 8;
const TITLE_HEIGHT = 22;
export const PRODUCT_GAP = 18;
// Of a table: a row, the padding of its cells, and what a discount adds under a row
export const ROW = 17;
export const PAD = 5;
export const DISCOUNT_ROW = 12;

// Without ligatures: a reader that copies or searches the text would get one f for the two of "Öffner"
export const PLAIN = { features: { liga: false } as unknown as PDFKit.Mixins.OpenTypeFeatures[] };

// Broken at its spaces alone: after a hyphen too, as pdfkit does, a number would be torn in two. The types have no such value
export const WHOLE_NUMBERS = { lineBreak: "whitespace" as unknown as boolean };

export const font = (doc: Doc, name: string, size: number, color = BLACK): Doc => doc.font(name).fontSize(size).fillColor(color);

export const write = (doc: Doc, text: string, x: number, y: number, options: PDFKit.Mixins.TextOptions): Doc =>
  doc.text(text, x, y, { ...PLAIN, ...options });

export const pages = (doc: Doc): number => doc.bufferedPageRange().count;

// So that what belongs together is not torn apart by the end of a page
export function keepTogether(doc: Doc, height: number): void {
  if (doc.y + height > LAST_Y) doc.addPage();
}

export interface Head {
  seller: Seller;
  client: Recipient;
  // [label, value] to the right of the address, the document's number first; one with no value is left out
  details: [string, string | null][];
  // A JPEG of the manager; null: none
  portrait: Buffer | null;
}

export function drawHead(doc: Doc, { seller, client, details, portrait }: Head): void {
  write(font(doc, BOLD, SIZE.title), seller.name ?? "", LEFT, TOP, { width: WIDTH, align: "right" });
  const addressWidth = DETAILS_X - LEFT - GAP * 2;
  write(font(doc, TEXT, SIZE.small, GREY), senderLine(seller), LEFT, ADDRESS_Y, { width: addressWidth });
  write(font(doc, TEXT, SIZE.text), addressLines(client).join("\n"), LEFT, doc.y + GAP, { width: addressWidth });
  const addressEnd = doc.y;

  const width = RIGHT - DETAILS_X;
  doc.y = ADDRESS_Y;
  details.forEach(([label, value], index) => {
    if (value === null) return;
    const { y } = doc;
    write(index === 0 ? font(doc, BOLD, SIZE.number) : font(doc, TEXT, SIZE.text), label, DETAILS_X, y, { width: width * 0.45 });
    const labelEnd = doc.y;
    write(doc, value, DETAILS_X + width * 0.45, y, { width: width * 0.55, align: "right" });
    doc.y = Math.max(doc.y, labelEnd) + 2;
  });
  if (portrait) {
    doc.image(portrait, RIGHT - PORTRAIT, doc.y + 4, { width: PORTRAIT, height: PORTRAIT });
    // The title is on its lower edge, to its left
    doc.y += PORTRAIT + 4 - TITLE_HEIGHT - 24;
  }
  doc.y = Math.max(doc.y, addressEnd) + 24;
}

export function drawOpening(doc: Doc, title: string, client: Recipient, intro: string): void {
  write(font(doc, BOLD, SIZE.title), title, LEFT, doc.y, { ...WHOLE_NUMBERS, width: WIDTH - PORTRAIT - GAP });
  doc.y += 12;
  write(font(doc, TEXT, SIZE.text), greeting(client), LEFT, doc.y, { width: WIDTH });
  doc.y += 6;
  write(doc, intro, LEFT, doc.y, { width: WIDTH });
  doc.y += 14;
}

export interface Column {
  title: string;
  width: number;
  // Its texts stand at the right unless it says so
  isLeft?: boolean;
}

// Of a plain row with a text that may not fit its column: ROW, and what the lines after the first add
export function rowHeight(doc: Doc, columns: Column[], texts: string[]): number {
  font(doc, TEXT, SIZE.text);
  const heights = columns.map(({ width }, index) => doc.heightOfString(texts[index] ?? "", { ...PLAIN, width: width - 2 * PAD }));
  return ROW + Math.max(0, ...heights.map((height) => height - doc.currentLineHeight(true)));
}

// What has no room in its column and the height is cut off
export function drawRow(doc: Doc, columns: Column[], texts: string[], { isBold = false, isBand = false, height = ROW } = {}): void {
  const { y } = doc;
  if (isBand) doc.rect(LEFT, y, WIDTH, height).fill(BAND);
  font(doc, isBold ? BOLD : TEXT, SIZE.text);
  let x = LEFT;
  columns.forEach(({ width, isLeft }, index) => {
    write(doc, texts[index] ?? "", x + PAD, y + 2, { width: width - 2 * PAD, align: isLeft ? "left" : "right", height });
    x += width;
  });
  doc.y = y + height;
}

export const drawHeader = (doc: Doc, columns: Column[]): void => drawRow(doc, columns, columns.map(({ title }) => title), { isBold: true, isBand: true });

export const hasDiscount = (discountPercent: string): boolean => Number(discountPercent) > 0;

// Under the sum it is taken off
export function drawDiscount(doc: Doc, percent: string, amount: string, x: number, y: number, width: number): void {
  write(font(doc, TEXT, SIZE.note, GREY), `(Rabatt ${percentText(percent)}: ${moneyText(amount)})`, x + PAD, y, { width: width - 2 * PAD, align: "right" });
}

// Money as text with a point
export interface Sum {
  net: string;
  vat: string;
  gross: string;
}

// amountWidth: of the column the amounts stand in, the last one of the table over them
export function drawSum(doc: Doc, { net, vat, gross }: Sum, vatPercent: string, amountWidth: number): void {
  const columns: Column[] = [{ title: "", width: WIDTH - amountWidth }, { title: "", width: amountWidth }];
  keepTogether(doc, ROW * 3 + GAP);
  drawRow(doc, columns, ["Gesamtbetrag netto", moneyText(net)], { isBand: true });
  drawRow(doc, columns, [`Umsatzsteuer ${percentText(vatPercent)}`, moneyText(vat)]);
  drawRow(doc, columns, ["Gesamtbetrag brutto", moneyText(gross)], { isBold: true, isBand: true });
  doc.y += PRODUCT_GAP;
}

export function drawDeliveryAddress(doc: Doc, address: string): void {
  const options = { ...PLAIN, width: WIDTH };
  keepTogether(doc, ROW + font(doc, TEXT, SIZE.text).heightOfString(address, options));
  write(font(doc, BOLD, SIZE.text), "Lieferadresse", LEFT, doc.y, { width: WIDTH });
  write(font(doc, TEXT, SIZE.text), address, LEFT, doc.y, { width: WIDTH });
  doc.y += PRODUCT_GAP;
}

const CLOSING_GAP = 12;

// lines: none for the regards alone
export function drawClosing(doc: Doc, lines: string[], manager: string): void {
  const texts = [...(lines.length ? [lines.join("\n")] : []), `${REGARDS}\n${manager}`];
  font(doc, TEXT, SIZE.text);
  // As high as it is: with more the regards would go to a page of their own though there is room
  keepTogether(doc, texts.reduce((height, text) => height + doc.heightOfString(text, { ...PLAIN, width: WIDTH }), CLOSING_GAP * (texts.length - 1)));
  texts.forEach((text, index) => {
    if (index > 0) doc.y += CLOSING_GAP;
    write(font(doc, TEXT, SIZE.text), text, LEFT, doc.y, { width: WIDTH });
  });
}

// Of the width: the last one takes an IBAN on one line
const FOOTER_SHARES = [0.22, 0.25, 0.24, 0.29];

function drawFooters(doc: Doc, seller: Seller): void {
  const columns = footerColumns(seller);
  const { start, count } = doc.bufferedPageRange();
  for (let page = start; page < start + count; page += 1) {
    doc.switchToPage(page);
    // The footer is below where the text ends: without this each line of it would start a page
    doc.page.margins.bottom = 0;
    write(font(doc, TEXT, SIZE.foot), `${page - start + 1}/${count}`, LEFT, LAST_Y + 10, { width: WIDTH, align: "right" });
    font(doc, TEXT, SIZE.foot, GREY);
    let x = LEFT;
    columns.forEach((lines, index) => {
      const width = WIDTH * (FOOTER_SHARES[index] ?? 0);
      write(doc, lines.join("\n"), x, LAST_Y + 28, { width: width - GAP, height: BOTTOM - 34 });
      x += width;
    });
  }
}

// The PDF of what draw puts on it, with our details at the foot of each page
export function renderPaper(title: string, seller: Seller, draw: (doc: Doc) => void): Promise<Buffer> {
  const doc = new PDFDocument({
    size: "A4", margins: { top: TOP, bottom: BOTTOM, left: LEFT, right: LEFT }, bufferPages: true, lang: "de-DE", displayTitle: true,
    info: { Title: title, Author: seller.name ?? "" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont(TEXT, path.join(FONTS, "NotoSans-Regular.ttf"));
  doc.registerFont(BOLD, path.join(FONTS, "NotoSans-Bold.ttf"));
  draw(doc);
  drawFooters(doc, seller);
  doc.end();
  return done;
}
