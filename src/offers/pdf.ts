// The PDF of an offer (docs/integrations.md, «Пропозиції»): A4 upright, drawn from OfferContent and pictures alone, so
// nothing else of the order can come into it. A plain look until the client's design (step 8 of stage 10).
import path from "node:path";
import PDFDocument from "pdfkit";
import type { OfferContent, OfferPrice, OfferProduct } from "./content.js";
import {
  addressLines, CLOSING, dayText, footerColumns, greeting, INTRO, moneyText, percentText, piecesText, REGARDS, senderLine,
} from "./german.js";

type Doc = InstanceType<typeof PDFDocument>;

// The same folder from src/ and from dist/; the Dockerfile copies it beside dist
const FONTS = path.join(import.meta.dirname, "../../assets/fonts");
const TEXT = "text";
const BOLD = "bold";

// Points, 72 to an inch
const LEFT = 54;
const TOP = 48;
// Holds the footer
const BOTTOM = 104;
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const WIDTH = PAGE_WIDTH - 2 * LEFT;
const RIGHT = LEFT + WIDTH;
const LAST_Y = PAGE_HEIGHT - BOTTOM;

const SIZE = { small: 7, foot: 7.5, note: 8, text: 9.5, product: 11, number: 12, title: 15 } as const;
const GREY = "#666666";
const BLACK = "#000000";
const LINK = "#0b57b0";
const BAND = "#ebebeb";

const ADDRESS_Y = 112;
const DETAILS_X = 330;
const PORTRAIT = 54;
const GAP = 8;

const MAIN_PHOTO = 150;
// The others in a row under it
const SIDE_PHOTO = { width: (WIDTH - 4 * GAP) / 5, height: 68 } as const;
const TITLE_HEIGHT = 22;
const PART_GAP = 6;
const PRODUCT_GAP = 18;
// Of a table: a row, the padding of its cells, and what a discount adds under a row
const ROW = 17;
const PAD = 5;
const DISCOUNT_ROW = 12;

export interface OfferPaper {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD, both
  issuedOn: string;
  validUntil: string;
  content: OfferContent;
  // JPEGs, both. pictures: of each product of the content in its order, the main one first
  portrait: Buffer | null;
  pictures: Buffer[][];
}

// Without ligatures: a reader that copies or searches the text would get one f for the two of "Öffner"
const PLAIN = { features: { liga: false } as unknown as PDFKit.Mixins.OpenTypeFeatures[] };

const font = (doc: Doc, name: string, size: number, color = BLACK): Doc => doc.font(name).fontSize(size).fillColor(color);

const write = (doc: Doc, text: string, x: number, y: number, options: PDFKit.Mixins.TextOptions): Doc => doc.text(text, x, y, { ...PLAIN, ...options });

// So that what belongs together is not torn apart by the end of a page
function keepTogether(doc: Doc, height: number): void {
  if (doc.y + height > LAST_Y) doc.addPage();
}

function drawHead(doc: Doc, { number, issuedOn, validUntil, content, portrait }: OfferPaper): void {
  const { seller, manager, client, productionTime } = content;
  write(font(doc, BOLD, SIZE.title), seller.name ?? "", LEFT, TOP, { width: WIDTH, align: "right" });
  const addressWidth = DETAILS_X - LEFT - GAP * 2;
  write(font(doc, TEXT, SIZE.small, GREY), senderLine(seller), LEFT, ADDRESS_Y, { width: addressWidth });
  write(font(doc, TEXT, SIZE.text), addressLines(client).join("\n"), LEFT, doc.y + GAP, { width: addressWidth });
  const addressEnd = doc.y;

  const width = RIGHT - DETAILS_X;
  const row = (label: string, value: string, name = TEXT, size: number = SIZE.text) => {
    const { y } = doc;
    write(font(doc, name, size), label, DETAILS_X, y, { width: width * 0.45 });
    const labelEnd = doc.y;
    write(doc, value, DETAILS_X + width * 0.45, y, { width: width * 0.55, align: "right" });
    doc.y = Math.max(doc.y, labelEnd) + 2;
  };
  doc.y = ADDRESS_Y;
  row("Angebots-Nr.", number ?? "Entwurf", BOLD, SIZE.number);
  row("Datum", dayText(issuedOn));
  row("Gültig bis", dayText(validUntil));
  if (productionTime !== null) row("Produktionszeit", productionTime);
  row("Ihr Ansprechpartner", manager);
  if (portrait) {
    doc.image(portrait, RIGHT - PORTRAIT, doc.y + 4, { width: PORTRAIT, height: PORTRAIT });
    // The title is on its lower edge, to its left
    doc.y += PORTRAIT + 4 - TITLE_HEIGHT - 24;
  }
  doc.y = Math.max(doc.y, addressEnd) + 24;
}

function drawIntro(doc: Doc, { number, content }: OfferPaper): void {
  write(font(doc, BOLD, SIZE.title), number === null ? "Angebot (Entwurf)" : `Angebot ${number}`, LEFT, doc.y, { width: WIDTH - PORTRAIT - GAP });
  doc.y += 12;
  write(font(doc, TEXT, SIZE.text), greeting(content.client), LEFT, doc.y, { width: WIDTH });
  doc.y += 6;
  write(doc, INTRO, LEFT, doc.y, { width: WIDTH });
  doc.y += 14;
}

interface Part {
  title: string | null;
  text: string;
  link?: string;
}

function partsOf({ description, features, printNote, link }: OfferProduct): Part[] {
  return [
    ...(description === null ? [] : [{ title: null, text: description }]),
    ...(features === null ? [] : [{ title: "Eigenschaften", text: features }]),
    ...(printNote === null ? [] : [{ title: "Druck", text: printNote }]),
    ...(link === null ? [] : [{ title: null, text: "Artikel online ansehen", link }]),
  ];
}

function partsHeight(doc: Doc, parts: Part[], width: number): number {
  return parts.reduce((height, { title, text }) => {
    const titleHeight = title === null ? 0 : font(doc, BOLD, SIZE.text).heightOfString(title, { ...PLAIN, width });
    return height + titleHeight + font(doc, TEXT, SIZE.text).heightOfString(text, { ...PLAIN, width }) + PART_GAP;
  }, 0);
}

function drawParts(doc: Doc, parts: Part[], x: number, width: number): void {
  for (const { title, text, link } of parts) {
    if (title !== null) {
      keepTogether(doc, ROW * 2);
      write(font(doc, BOLD, SIZE.text), title, x, doc.y, { width });
    }
    write(font(doc, TEXT, SIZE.text, link === undefined ? BLACK : LINK), text, x, doc.y, { width, ...(link === undefined ? {} : { link, underline: true }) });
    doc.y += PART_GAP;
  }
}

const pages = (doc: Doc): number => doc.bufferedPageRange().count;

// The main photo with the texts to its right, and the other photos under both
function drawPhotosAndTexts(doc: Doc, parts: Part[], [main, ...others]: Buffer[], { x, width }: TextPlace): void {
  const { y } = doc;
  const pagesBefore = pages(doc);
  if (main) doc.image(main, LEFT, y, { fit: [MAIN_PHOTO, MAIN_PHOTO], align: "center", valign: "center" });
  doc.y = y;
  drawParts(doc, parts, x, width);
  // Long texts may have gone on to the next page, past the photo
  if (main && pages(doc) === pagesBefore) doc.y = Math.max(doc.y, y + MAIN_PHOTO + GAP);
  if (!others.length) return;
  keepTogether(doc, SIDE_PHOTO.height + GAP);
  const top = doc.y;
  others.forEach((photo, index) => {
    doc.image(photo, LEFT + index * (SIDE_PHOTO.width + GAP), top, { fit: [SIDE_PHOTO.width, SIDE_PHOTO.height], align: "center", valign: "center" });
  });
  doc.y = top + SIDE_PHOTO.height + GAP;
}

interface Column {
  title: string;
  width: number;
}

const COLUMN = { quantity: 90, unitPrice: 130, net: 130, gross: WIDTH - 350 } as const;

function drawRow(doc: Doc, columns: Column[], texts: string[], { isBold = false, isBand = false } = {}): void {
  const { y } = doc;
  if (isBand) doc.rect(LEFT, y, WIDTH, ROW).fill(BAND);
  font(doc, isBold ? BOLD : TEXT, SIZE.text);
  let x = LEFT;
  columns.forEach(({ width }, index) => {
    write(doc, texts[index] ?? "", x + PAD, y + 2, { width: width - 2 * PAD, align: "right", height: ROW });
    x += width;
  });
  doc.y = y + ROW;
}

const hasDiscount = (discountPercent: string): boolean => Number(discountPercent) > 0;
// Of one quantity
const rowHeight = ({ discountPercent }: OfferProduct): number => ROW + (hasDiscount(discountPercent) ? DISCOUNT_ROW : 0);

function drawPrices(doc: Doc, product: OfferProduct, isPerson: boolean): void {
  const { prices, discountPercent } = product;
  const columns: Column[] = [
    { title: "Menge", width: COLUMN.quantity }, { title: isPerson ? "Einzelpreis brutto" : "Einzelpreis netto", width: COLUMN.unitPrice },
    { title: "Gesamt netto", width: COLUMN.net }, { title: "Gesamt brutto", width: COLUMN.gross },
  ];
  const header = () => drawRow(doc, columns, columns.map(({ title }) => title), { isBold: true, isBand: true });
  // The first quantity goes with the header, and so does each on a new page. Exactly as high as they are: drawProduct
  // counts on it
  keepTogether(doc, ROW + rowHeight(product));
  header();
  const line = ({ quantity, unitPrice, discountAmount, net, gross }: OfferPrice) => {
    if (doc.y + rowHeight(product) > LAST_Y) {
      doc.addPage();
      header();
    }
    drawRow(doc, columns, [piecesText(quantity), moneyText(unitPrice), moneyText(net), moneyText(gross)]);
    if (!hasDiscount(discountPercent)) return;
    // Under the sum it is taken off
    const { y } = doc;
    const x = LEFT + COLUMN.quantity + COLUMN.unitPrice + (isPerson ? COLUMN.net : 0);
    write(font(doc, TEXT, SIZE.note, GREY), `(Rabatt ${percentText(discountPercent)}: ${moneyText(discountAmount)})`, x + PAD, y - 2,
      { width: (isPerson ? COLUMN.gross : COLUMN.net) - 2 * PAD, align: "right" });
    doc.y = y + DISCOUNT_ROW;
  };
  prices.forEach(line);
}

interface TextPlace {
  x: number;
  width: number;
}

// The product on one page where a page can hold it; the first one starts under the greeting whatever its length, or the
// first page would have nothing else
function drawProduct(doc: Doc, product: OfferProduct, index: number, photos: Buffer[], isPerson: boolean): void {
  const parts = partsOf(product);
  const place = photos.length ? { x: LEFT + MAIN_PHOTO + 14, width: WIDTH - MAIN_PHOTO - 14 } : { x: LEFT, width: WIDTH };
  const pricesHeight = ROW + product.prices.length * rowHeight(product);
  const title = `${index + 1}. ${product.title}`;
  const titleHeight = font(doc, BOLD, SIZE.product).heightOfString(title, { ...PLAIN, width: WIDTH }) + PART_GAP;
  const height = titleHeight + Math.max(photos.length ? MAIN_PHOTO + GAP : 0, partsHeight(doc, parts, place.width))
    + (photos.length > 1 ? SIDE_PHOTO.height + GAP : 0) + pricesHeight;
  const isWhole = index > 0 && height <= LAST_Y - TOP;
  keepTogether(doc, isWhole ? height : titleHeight + (photos.length ? MAIN_PHOTO : ROW * 3));
  write(font(doc, BOLD, SIZE.product), title, LEFT, doc.y, { width: WIDTH });
  doc.y += PART_GAP;
  drawPhotosAndTexts(doc, parts, photos, place);
  drawPrices(doc, product, isPerson);
  doc.y += PRODUCT_GAP;
}

function drawSum(doc: Doc, { sum, vatPercent }: OfferContent): void {
  if (!sum) {
    // The rate stands beside the sum, and without one it would be nowhere
    keepTogether(doc, ROW);
    write(font(doc, TEXT, SIZE.text), `Bruttopreise inkl. ${percentText(vatPercent)} Umsatzsteuer.`, LEFT, doc.y, { width: WIDTH });
    doc.y += PRODUCT_GAP;
    return;
  }
  const columns: Column[] = [{ title: "", width: WIDTH - COLUMN.gross }, { title: "", width: COLUMN.gross }];
  keepTogether(doc, ROW * 3 + GAP);
  drawRow(doc, columns, ["Gesamtbetrag netto", moneyText(sum.net)], { isBand: true });
  drawRow(doc, columns, [`Umsatzsteuer ${percentText(vatPercent)}`, moneyText(sum.vat)]);
  drawRow(doc, columns, ["Gesamtbetrag brutto", moneyText(sum.gross)], { isBold: true, isBand: true });
  doc.y += PRODUCT_GAP;
}

function drawClosing(doc: Doc, { manager }: OfferContent): void {
  keepTogether(doc, 90);
  write(font(doc, TEXT, SIZE.text), CLOSING.join("\n"), LEFT, doc.y, { width: WIDTH });
  doc.y += 12;
  write(doc, `${REGARDS}\n${manager}`, LEFT, doc.y, { width: WIDTH });
}

// Of the width: the last one takes an IBAN on one line
const FOOTER_SHARES = [0.22, 0.25, 0.24, 0.29];

function drawFooters(doc: Doc, { seller }: OfferContent): void {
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

export function renderOffer(paper: OfferPaper): Promise<Buffer> {
  const { number, content, pictures } = paper;
  const doc = new PDFDocument({
    size: "A4", margins: { top: TOP, bottom: BOTTOM, left: LEFT, right: LEFT }, bufferPages: true, lang: "de-DE", displayTitle: true,
    info: { Title: number === null ? "Angebot (Entwurf)" : `Angebot ${number}`, Author: content.seller.name ?? "" },
  });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
  doc.registerFont(TEXT, path.join(FONTS, "NotoSans-Regular.ttf"));
  doc.registerFont(BOLD, path.join(FONTS, "NotoSans-Bold.ttf"));
  drawHead(doc, paper);
  drawIntro(doc, paper);
  content.products.forEach((product, index) => drawProduct(doc, product, index, pictures[index] ?? [], content.client.kind === "person"));
  drawSum(doc, content);
  drawClosing(doc, content);
  drawFooters(doc, content);
  doc.end();
  return done;
}
