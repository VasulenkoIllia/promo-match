// The PDF of an offer (docs/integrations.md, «Пропозиції»): drawn from OfferContent and pictures alone, so nothing else of
// the order can come into it, on the paper all the documents share (src/documents/paper.ts).
import { dayText, moneyText, percentText, piecesText } from "../documents/german.js";
import {
  BLACK, BOLD, type Column, type Doc, DISCOUNT_ROW, drawClosing, drawDiscount, drawHead, drawHeader, drawOpening, drawRow, drawSum, font, GAP,
  hasDiscount, keepTogether, LAST_Y, LEFT, pages, PLAIN, PRODUCT_GAP, renderPaper, ROW, SIZE, TEXT, TOP, WIDTH, write,
} from "../documents/paper.js";
import type { OfferContent, OfferPrice, OfferProduct } from "./content.js";

// As the client's samples have them, until the texts of step 8
const INTRO = "vielen Dank für Ihre Anfrage und Ihr Interesse an unseren Produkten. Gerne unterbreiten wir Ihnen folgendes freibleibendes Angebot:";
const closingLines = (validUntil: string): string[] => [
  `Dieses Angebot ist bis einschließlich ${dayText(validUntil)} gültig.`, "",
  "Für Rückfragen oder Änderungswünsche stehen wir Ihnen gerne zur Verfügung.", "Wir freuen uns auf Ihren Auftrag.",
];

const LINK = "#0b57b0";
const MAIN_PHOTO = 150;
// The others in a row under it
const SIDE_PHOTO = { width: (WIDTH - 4 * GAP) / 5, height: 68 } as const;
const PART_GAP = 6;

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

const COLUMN = { quantity: 90, unitPrice: 130, net: 130, gross: WIDTH - 350 } as const;

// Of one quantity
const rowHeight = ({ discountPercent }: OfferProduct): number => ROW + (hasDiscount(discountPercent) ? DISCOUNT_ROW : 0);

function drawPrices(doc: Doc, product: OfferProduct, isPerson: boolean): void {
  const { prices, discountPercent } = product;
  const columns: Column[] = [
    { title: "Menge", width: COLUMN.quantity }, { title: isPerson ? "Einzelpreis brutto" : "Einzelpreis netto", width: COLUMN.unitPrice },
    { title: "Gesamt netto", width: COLUMN.net }, { title: "Gesamt brutto", width: COLUMN.gross },
  ];
  // The first quantity goes with the header, and so does each on a new page. Exactly as high as they are: drawProduct
  // counts on it
  keepTogether(doc, ROW + rowHeight(product));
  drawHeader(doc, columns);
  const line = ({ quantity, unitPrice, discountAmount, net, gross }: OfferPrice) => {
    if (doc.y + rowHeight(product) > LAST_Y) {
      doc.addPage();
      drawHeader(doc, columns);
    }
    drawRow(doc, columns, [piecesText(quantity), moneyText(unitPrice), moneyText(net), moneyText(gross)]);
    if (!hasDiscount(discountPercent)) return;
    const { y } = doc;
    const x = LEFT + COLUMN.quantity + COLUMN.unitPrice + (isPerson ? COLUMN.net : 0);
    drawDiscount(doc, discountPercent, discountAmount, x, y - 2, isPerson ? COLUMN.gross : COLUMN.net);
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

function drawEnd(doc: Doc, { sum, vatPercent, manager }: OfferContent, validUntil: string): void {
  if (sum) drawSum(doc, sum, vatPercent, COLUMN.gross);
  else {
    // The rate stands beside the sum, and without one it would be nowhere
    keepTogether(doc, ROW);
    write(font(doc, TEXT, SIZE.text), `Bruttopreise inkl. ${percentText(vatPercent)} Umsatzsteuer.`, LEFT, doc.y, { width: WIDTH });
    doc.y += PRODUCT_GAP;
  }
  drawClosing(doc, closingLines(validUntil), manager);
}

export function renderOffer({ number, issuedOn, validUntil, content, portrait, pictures }: OfferPaper): Promise<Buffer> {
  const { seller, client, manager, productionTime, products } = content;
  const title = number === null ? "Angebot (Entwurf)" : `Angebot ${number}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait,
      details: [
        ["Angebots-Nr.", number ?? "Entwurf"], ["Datum", dayText(issuedOn)], ["Gültig bis", dayText(validUntil)],
        ["Produktionszeit", productionTime], ["Ihr Ansprechpartner", manager],
      ],
    });
    drawOpening(doc, title, client, INTRO);
    products.forEach((product, index) => drawProduct(doc, product, index, pictures[index] ?? [], client.kind === "person"));
    drawEnd(doc, content, validUntil);
  });
}
