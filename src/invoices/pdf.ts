// The PDFs of the invoices of an order (docs/integrations.md, «Рахунки й оплати»): after the delivery, «Rechnung», or
// «Schlussrechnung» where the client was asked for a part before, and that one. Drawn from their contents alone
// (src/invoices/content.ts), on the paper all the documents share (src/documents/paper.ts).
import { dayText, moneyText, paymentLines, percentText } from "../documents/german.js";
import { type Column, type Doc, drawClosing, drawHead, drawHeader, drawOpening, drawRow, drawSum, keepTogether, PRODUCT_GAP, renderPaper, ROW, rowHeight, WIDTH } from "../documents/paper.js";
import { drawLumpSum, drawPricedProducts, TOTAL_WIDTH } from "../documents/product-table.js";
import type { InvoiceContent, PrepaymentContent } from "./content.js";
import { MAX_PERCENT } from "./request.js";

// As the client's samples have it, until the texts of step 8
const INTRO = "vielen Dank für Ihren Auftrag und das damit verbundene Vertrauen!\nHiermit stelle ich Ihnen die folgenden Leistungen in Rechnung:";

export interface PaperHead {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD, both
  issuedOn: string;
  dueOn: string;
}

export interface InvoicePaper<Content> extends PaperHead {
  content: Content;
}

interface Drawing {
  // «Rechnung»
  name: string;
  // The document it is made of
  from: string;
  // Between the opening and the closing
  draw: (doc: Doc) => void;
  // When and where to pay
  closing: string[];
}

function renderNamed({ number, issuedOn, content }: InvoicePaper<InvoiceContent | PrepaymentContent>, { name, from, draw, closing }: Drawing): Promise<Buffer> {
  const { seller, client, clientNumber, manager, deliveredOn } = content;
  const title = `${name} ${number === null ? "(Entwurf)" : `Nr. ${number}`} aus ${from}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait: null,
      details: [
        ["Rechnungs-Nr.", number ?? "Entwurf"], ["Rechnungsdatum", dayText(issuedOn)], ["Lieferdatum", dayText(deliveredOn)],
        ["Ihre Kundennummer", clientNumber], ["Ihr Ansprechpartner", manager],
      ],
    });
    drawOpening(doc, title, client, INTRO);
    draw(doc);
    drawClosing(doc, closing, manager);
  });
}

// What one is called, and the row it has: of a part, and of the whole sum, as the client's samples have them. The client
// has still to settle on the name (docs/decisions.md)
function prepaymentWords({ percent, confirmationNumber }: Pick<PrepaymentContent, "percent" | "confirmationNumber">): { name: string; row: string } {
  const source = `Auftragsbestätigung ${confirmationNumber}`;
  const share = percentText(String(percent));
  return percent === MAX_PERCENT
    ? { name: "Abschlagsrechnung", row: `${share} Vorauszahlung gemäß ${source}` } : { name: "Teilrechnung", row: `${share} Teilrechnung aus ${source}` };
}

export function renderPrepayment(paper: InvoicePaper<PrepaymentContent>): Promise<Buffer> {
  const { content, dueOn } = paper;
  const { client, percent, confirmationNumber, paymentDays, sum, vatPercent } = content;
  const { name, row } = prepaymentWords(content);
  return renderNamed(paper, {
    name, from: `Auftragsbestätigung ${confirmationNumber}`,
    draw: (doc) => {
      drawLumpSum(doc, row, client.kind === "person" ? sum.gross : sum.net);
      drawSum(doc, sum, vatPercent, TOTAL_WIDTH);
    },
    closing: paymentLines(paymentDays, dueOn, percent === MAX_PERCENT),
  });
}

type FinalContent = InvoiceContent & { prepayment: NonNullable<InvoiceContent["prepayment"]> };

const isFinal = (content: InvoiceContent): content is FinalContent => content.prepayment !== null;

const MONEY_COLUMNS: Column[] = ["Netto", "USt.", "Brutto"].map((title) => ({ title, width: TOTAL_WIDTH }));
// What the columns of money leave to the others
const REST_WIDTH = WIDTH - MONEY_COLUMNS.length * TOTAL_WIDTH;
const DAY_WIDTH = 63;
const RATE_WIDTH = 62;
const DEDUCTED_COLUMNS: Column[] = [
  { title: "Datum", width: DAY_WIDTH, isLeft: true }, { title: "Rechnungs-Nr.", width: REST_WIDTH - DAY_WIDTH - RATE_WIDTH, isLeft: true },
  { title: "Steuersatz", width: RATE_WIDTH }, ...MONEY_COLUMNS,
];
// The sum of the table names itself across the columns with no money in them
const DEDUCTED_SUM_COLUMNS: Column[] = [{ title: "", width: REST_WIDTH, isLeft: true }, ...MONEY_COLUMNS];
const LEFT_COLUMNS: Column[] = [{ title: "Beschreibung", width: WIDTH - TOTAL_WIDTH, isLeft: true }, { title: "Betrag", width: TOTAL_WIDTH }];

// A heading over a table, kept on a page with all of its rows; height: of these
function drawTitled(doc: Doc, title: string, height: number, draw: () => void): void {
  keepTogether(doc, ROW + height);
  drawRow(doc, [{ title, width: WIDTH, isLeft: true }], [title], { isBold: true });
  draw();
  doc.y += PRODUCT_GAP;
}

// What the client was asked for before, and what is left of the sum: on the page of the products while there is room,
// whether the closing goes to the next one or not (owner's decision 2027-01-01)
function drawDeduction(doc: Doc, content: FinalContent): void {
  const { prepayment: { number, issuedOn, percent, sum: asked }, sum, left, vatPercent, confirmationNumber } = content;
  const names = `${prepaymentWords({ percent, confirmationNumber }).name}en`;
  const askedTexts = [asked.net, asked.vat, asked.gross].map(moneyText);
  const askedRow = [dayText(issuedOn), number, percentText(vatPercent), ...askedTexts];
  // A number with a long prefix takes more lines than one
  const height = rowHeight(doc, DEDUCTED_COLUMNS, askedRow);
  drawTitled(doc, `Verrechnung der ${names}`, ROW * 2 + height, () => {
    drawHeader(doc, DEDUCTED_COLUMNS);
    drawRow(doc, DEDUCTED_COLUMNS, askedRow, { height });
    drawRow(doc, DEDUCTED_SUM_COLUMNS, [`Summe ${names}`, ...askedTexts], { isBold: true });
  });
  drawTitled(doc, "Schlussrechnung", ROW * 6, () => {
    drawHeader(doc, LEFT_COLUMNS);
    drawRow(doc, LEFT_COLUMNS, ["Summe Schlussrechnung brutto", moneyText(sum.gross)]);
    drawRow(doc, LEFT_COLUMNS, [`Summe ${names} brutto`, moneyText(asked.gross)]);
    drawRow(doc, LEFT_COLUMNS, ["Gesamtbetrag netto", moneyText(left.net)], { isBand: true });
    drawRow(doc, LEFT_COLUMNS, [`zzgl. Umsatzsteuer ${percentText(vatPercent)}`, moneyText(left.vat)]);
    drawRow(doc, LEFT_COLUMNS, ["Verbleibende Restforderung brutto", moneyText(left.gross)], { isBold: true, isBand: true });
  });
}

export function renderInvoice(paper: InvoicePaper<InvoiceContent>): Promise<Buffer> {
  const { content, dueOn } = paper;
  const { products, sum, left, vatPercent, paymentDays, deliveryNoteNumber, confirmationNumber } = content;
  const final = isFinal(content) ? content : null;
  // Nothing is left after the whole sum was asked for before: the client is not told to pay it again
  const closing = final && Number(left.gross) === 0 ? [] : paymentLines(paymentDays, dueOn);
  return renderNamed(paper, {
    ...(final ? { name: "Schlussrechnung", from: `Auftragsbestätigung ${confirmationNumber}` } : { name: "Rechnung", from: `Lieferschein ${deliveryNoteNumber}` }),
    draw: (doc) => {
      drawPricedProducts(doc, products);
      drawSum(doc, sum, vatPercent, TOTAL_WIDTH);
      if (final) drawDeduction(doc, final);
    },
    closing,
  });
}
