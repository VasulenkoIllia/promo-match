// The table of the products in the documents made of the offer approved (docs/integrations.md, «Документи»): with what
// each costs the client, or with the pieces alone for a document that names no price. No product is torn apart by the end
// of a page, and each page starts with the header.
import { moneyText, piecesText } from "./german.js";
import {
  BOLD, type Column, type Doc, DISCOUNT_ROW, drawDiscount, drawHeader, drawRow, font, GAP, GREY, hasDiscount, keepTogether, LAST_Y, LEFT, PAD, pages,
  PLAIN, ROW, SIZE, TEXT, WHOLE_NUMBERS, WIDTH, write,
} from "./paper.js";

const NUMBERS = { place: 34, quantity: 76, unitPrice: 84, total: 92 } as const;
// Of the last column: the sum under the table stands in it too
export const TOTAL_WIDTH = NUMBERS.total;
const TITLE_X = LEFT + NUMBERS.place + PAD;
// Under the total, and wider than its column: a large discount would not fit on one line
const DISCOUNT = { x: LEFT + WIDTH - NUMBERS.total - NUMBERS.unitPrice, width: NUMBERS.total + NUMBERS.unitPrice } as const;
const ITEM_GAP = 6;

const QUANTITY: Column = { title: "Menge", width: NUMBERS.quantity };
const PRICES: Column[] = [{ title: "Einzelpreis", width: NUMBERS.unitPrice }, { title: "Gesamtpreis", width: NUMBERS.total }];

// numbers: the columns to the right of the titles
function columnsWith(numbers: Column[]): Column[] {
  const width = numbers.reduce((left, column) => left - column.width, WIDTH - NUMBERS.place);
  return [{ title: "Pos.", width: NUMBERS.place, isLeft: true }, { title: "Beschreibung", width, isLeft: true }, ...numbers];
}

// What is ordered, in the offer's words
export interface ListedProduct {
  title: string;
  // Those of the offer, which tell one colour of a product from another; null: none
  features: string | null;
  printNote: string | null;
  quantity: number;
}

// Money as text with a point, in EUR: net for an organisation, with VAT for a person
export interface PricedProduct extends ListedProduct {
  unitPrice: string;
  discountPercent: string;
  // Off the pieces at that price, "0.00" with no discount
  discountAmount: string;
  // After the discount
  total: string;
}

const inOneLine = (text: string): string => text.replaceAll(/\s*\n\s*/g, "; ");

function detailsOf({ features, printNote }: ListedProduct): string {
  return [features && inOneLine(features), printNote && `Druck: ${inOneLine(printNote)}`].filter(Boolean).join("\n");
}

interface Table<Product extends ListedProduct> {
  columns: Column[];
  // Under the numbers of its columns
  texts: (product: Product) => string[];
  discountOf: (product: Product) => { percent: string; amount: string } | null;
  // Of a title that names a document
  titleOptions?: PDFKit.Mixins.TextOptions;
}

function drawTable<Product extends ListedProduct>(doc: Doc, products: Product[], { columns, texts, discountOf, titleOptions }: Table<Product>): void {
  const titleWidth = (columns[1]?.width ?? 0) - 2 * PAD;
  const heightOf = (product: Product): number => {
    const options = { ...PLAIN, width: titleWidth };
    const details = detailsOf(product);
    const height = font(doc, BOLD, SIZE.text).heightOfString(product.title, { ...options, ...titleOptions })
      + (details ? font(doc, TEXT, SIZE.note).heightOfString(details, options) : 0);
    return Math.max(height + 2, ROW + (discountOf(product) ? DISCOUNT_ROW : 0));
  };
  const draw = (product: Product, index: number, height: number): void => {
    const { y } = doc;
    const pagesBefore = pages(doc);
    drawRow(doc, columns, [`${index + 1}.`, "", ...texts(product)]);
    const discount = discountOf(product);
    if (discount) drawDiscount(doc, discount.percent, discount.amount, DISCOUNT.x, y + ROW - 2, DISCOUNT.width);
    write(font(doc, BOLD, SIZE.text), product.title, TITLE_X, y + 2, { ...titleOptions, width: titleWidth });
    const details = detailsOf(product);
    if (details) write(font(doc, TEXT, SIZE.note, GREY), details, TITLE_X, doc.y, { width: titleWidth });
    // Texts longer than a page end on the next one
    doc.y = (pages(doc) === pagesBefore ? y + height : doc.y) + ITEM_GAP;
  };
  products.forEach((product, index) => {
    const height = heightOf(product);
    if (index === 0) keepTogether(doc, ROW + height);
    const isNewPage = index > 0 && doc.y + height > LAST_Y;
    if (isNewPage) doc.addPage();
    if (index === 0 || isNewPage) {
      drawHeader(doc, columns);
      doc.y += 2;
    }
    draw(product, index, height);
  });
  doc.y += GAP;
}

export function drawPricedProducts(doc: Doc, products: PricedProduct[]): void {
  drawTable(doc, products, {
    columns: columnsWith([QUANTITY, ...PRICES]),
    texts: ({ quantity, unitPrice, total }) => [piecesText(quantity), moneyText(unitPrice), moneyText(total)],
    discountOf: ({ discountPercent, discountAmount }) => (hasDiscount(discountPercent) ? { percent: discountPercent, amount: discountAmount } : null),
  });
}

// One row for a part of the sum, which is of no number of pieces
export function drawLumpSum(doc: Doc, title: string, amount: string): void {
  drawTable(doc, [{ title, features: null, printNote: null, quantity: 1 }], {
    columns: columnsWith([QUANTITY, ...PRICES]), texts: () => ["pauschal", moneyText(amount), moneyText(amount)], discountOf: () => null,
    titleOptions: WHOLE_NUMBERS,
  });
}

export function drawListedProducts(doc: Doc, products: ListedProduct[]): void {
  drawTable(doc, products, { columns: columnsWith([QUANTITY]), texts: ({ quantity }) => [piecesText(quantity)], discountOf: () => null });
}
