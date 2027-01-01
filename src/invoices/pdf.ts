// The PDF of an invoice after the delivery, «Rechnung» (docs/integrations.md, «Рахунки й оплати»): drawn from
// InvoiceContent alone, on the paper all the documents share (src/documents/paper.ts).
import { dayText, paymentLines } from "../documents/german.js";
import { drawClosing, drawHead, drawOpening, drawSum, renderPaper } from "../documents/paper.js";
import { drawPricedProducts, TOTAL_WIDTH } from "../documents/product-table.js";
import type { InvoiceContent } from "./content.js";

// As the client's samples have it, until the texts of step 8
const INTRO = "vielen Dank für Ihren Auftrag und das damit verbundene Vertrauen!\nHiermit stelle ich Ihnen die folgenden Leistungen in Rechnung:";

export interface InvoicePaper {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD, both
  issuedOn: string;
  dueOn: string;
  content: InvoiceContent;
}

export function renderInvoice({ number, issuedOn, dueOn, content }: InvoicePaper): Promise<Buffer> {
  const { seller, client, clientNumber, manager, deliveryNoteNumber, deliveredOn, paymentDays, products, sum, vatPercent } = content;
  const title = `${number === null ? "Rechnung (Entwurf)" : `Rechnung Nr. ${number}`} aus Lieferschein ${deliveryNoteNumber}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait: null,
      details: [
        ["Rechnungs-Nr.", number ?? "Entwurf"], ["Rechnungsdatum", dayText(issuedOn)], ["Lieferdatum", dayText(deliveredOn)],
        ["Ihre Kundennummer", clientNumber], ["Ihr Ansprechpartner", manager],
      ],
    });
    drawOpening(doc, title, client, INTRO);
    drawPricedProducts(doc, products);
    drawSum(doc, sum, vatPercent, TOTAL_WIDTH);
    drawClosing(doc, paymentLines(paymentDays, dueOn), manager);
  });
}
