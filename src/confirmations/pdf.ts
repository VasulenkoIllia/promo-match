// The PDF of a confirmation of an order, «Auftragsbestätigung» (docs/integrations.md, «Підтвердження»): drawn from
// ConfirmationContent alone, on the paper all the documents share (src/documents/paper.ts).
import { dayText, moneyText, piecesText } from "../documents/german.js";
import {
  BOLD, type Column, type Doc, DISCOUNT_ROW, drawClosing, drawDiscount, drawHead, drawHeader, drawOpening, drawRow, drawSum, font, GAP, GREY,
  hasDiscount, keepTogether, LAST_Y, LEFT, PAD, pages, PLAIN, PRODUCT_GAP, renderPaper, ROW, SIZE, TEXT, WIDTH, write,
} from "../documents/paper.js";
import type { ConfirmationContent, ConfirmedProduct } from "./content.js";

// As the client's samples have them, until the texts of step 8
const INTRO = "vielen Dank für Ihre Anfrage. Gerne unterbreiten wir Ihnen das gewünschte freibleibende Angebot:";
const CLOSING = ["Für Rückfragen stehen wir Ihnen jederzeit gerne zur Verfügung.", "Wir bedanken uns sehr für Ihr Vertrauen."];

const NUMBERS = { place: 34, quantity: 76, unitPrice: 84, total: 92 } as const;
const COLUMNS: Column[] = [
  { title: "Pos.", width: NUMBERS.place, isLeft: true },
  { title: "Beschreibung", width: WIDTH - NUMBERS.place - NUMBERS.quantity - NUMBERS.unitPrice - NUMBERS.total, isLeft: true },
  { title: "Menge", width: NUMBERS.quantity }, { title: "Einzelpreis", width: NUMBERS.unitPrice }, { title: "Gesamtpreis", width: NUMBERS.total },
];
const TITLE_X = LEFT + NUMBERS.place + PAD;
const TITLE_WIDTH = WIDTH - NUMBERS.place - NUMBERS.quantity - NUMBERS.unitPrice - NUMBERS.total - 2 * PAD;
// Under the total, and wider than its column: a large discount would not fit on one line
const DISCOUNT = { x: LEFT + WIDTH - NUMBERS.total - NUMBERS.unitPrice, width: NUMBERS.total + NUMBERS.unitPrice } as const;
const ITEM_GAP = 6;

export interface ConfirmationPaper {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD
  issuedOn: string;
  content: ConfirmationContent;
}

const inOneLine = (text: string): string => text.replaceAll(/\s*\n\s*/g, "; ");

function detailsOf({ features, printNote }: ConfirmedProduct): string {
  return [features && inOneLine(features), printNote && `Druck: ${inOneLine(printNote)}`].filter(Boolean).join("\n");
}

function productHeight(doc: Doc, product: ConfirmedProduct): number {
  const options = { ...PLAIN, width: TITLE_WIDTH };
  const details = detailsOf(product);
  const texts = font(doc, BOLD, SIZE.text).heightOfString(product.title, options)
    + (details ? font(doc, TEXT, SIZE.note).heightOfString(details, options) : 0);
  return Math.max(texts + 2, ROW + (hasDiscount(product.discountPercent) ? DISCOUNT_ROW : 0));
}

function drawProduct(doc: Doc, product: ConfirmedProduct, index: number, height: number): void {
  const { title, quantity, unitPrice, total, discountPercent, discountAmount } = product;
  const { y } = doc;
  const pagesBefore = pages(doc);
  drawRow(doc, COLUMNS, [`${index + 1}.`, "", piecesText(quantity), moneyText(unitPrice), moneyText(total)]);
  if (hasDiscount(discountPercent)) drawDiscount(doc, discountPercent, discountAmount, DISCOUNT.x, y + ROW - 2, DISCOUNT.width);
  write(font(doc, BOLD, SIZE.text), title, TITLE_X, y + 2, { width: TITLE_WIDTH });
  const details = detailsOf(product);
  if (details) write(font(doc, TEXT, SIZE.note, GREY), details, TITLE_X, doc.y, { width: TITLE_WIDTH });
  // Texts longer than a page end on the next one
  doc.y = (pages(doc) === pagesBefore ? y + height : doc.y) + ITEM_GAP;
}

function drawProducts(doc: Doc, products: ConfirmedProduct[]): void {
  products.forEach((product, index) => {
    const height = productHeight(doc, product);
    if (index === 0) keepTogether(doc, ROW + height);
    const isNewPage = index > 0 && doc.y + height > LAST_Y;
    if (isNewPage) doc.addPage();
    if (index === 0 || isNewPage) {
      drawHeader(doc, COLUMNS);
      doc.y += 2;
    }
    drawProduct(doc, product, index, height);
  });
  doc.y += GAP;
}

function drawDelivery(doc: Doc, { deliveryAddress, comment }: ConfirmationContent): void {
  if (deliveryAddress !== null) {
    const options = { ...PLAIN, width: WIDTH };
    keepTogether(doc, ROW + font(doc, TEXT, SIZE.text).heightOfString(deliveryAddress, options));
    write(font(doc, BOLD, SIZE.text), "Lieferadresse", LEFT, doc.y, { width: WIDTH });
    write(font(doc, TEXT, SIZE.text), deliveryAddress, LEFT, doc.y, { width: WIDTH });
    doc.y += PRODUCT_GAP;
  }
  if (comment !== null) {
    write(font(doc, TEXT, SIZE.text), comment, LEFT, doc.y, { width: WIDTH });
    doc.y += PRODUCT_GAP;
  }
}

export function renderConfirmation({ number, issuedOn, content }: ConfirmationPaper): Promise<Buffer> {
  const { seller, client, manager, offerNumber, deliveryTime, products, sum, vatPercent } = content;
  const title = `${number === null ? "Auftragsbestätigung (Entwurf)" : `Auftragsbestätigung Nr. ${number}`} aus Angebot ${offerNumber}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait: null,
      details: [["Auftrags-Nr.", number ?? "Entwurf"], ["Datum", dayText(issuedOn)], ["Lieferzeit", deliveryTime], ["Ihr Ansprechpartner", manager]],
    });
    drawOpening(doc, title, client, INTRO);
    drawProducts(doc, products);
    drawSum(doc, sum, vatPercent, NUMBERS.total);
    drawDelivery(doc, content);
    drawClosing(doc, CLOSING, manager);
  });
}
