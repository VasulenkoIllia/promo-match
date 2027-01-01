// The PDF of a confirmation of an order, «Auftragsbestätigung» (docs/integrations.md, «Підтвердження»): drawn from
// ConfirmationContent alone, on the paper all the documents share (src/documents/paper.ts).
import { dayText, ORDERED_CLOSING, ORDERED_INTRO } from "../documents/german.js";
import {
  drawClosing, drawDeliveryAddress, drawHead, drawOpening, drawSum, font, LEFT, PRODUCT_GAP, renderPaper, SIZE, TEXT, WIDTH, write,
} from "../documents/paper.js";
import { drawPricedProducts, TOTAL_WIDTH } from "../documents/product-table.js";
import type { ConfirmationContent } from "./content.js";

export interface ConfirmationPaper {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD
  issuedOn: string;
  content: ConfirmationContent;
}

export function renderConfirmation({ number, issuedOn, content }: ConfirmationPaper): Promise<Buffer> {
  const { seller, client, manager, offerNumber, deliveryTime, deliveryAddress, comment, products, sum, vatPercent } = content;
  const title = `${number === null ? "Auftragsbestätigung (Entwurf)" : `Auftragsbestätigung Nr. ${number}`} aus Angebot ${offerNumber}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait: null,
      details: [["Auftrags-Nr.", number ?? "Entwurf"], ["Datum", dayText(issuedOn)], ["Lieferzeit", deliveryTime], ["Ihr Ansprechpartner", manager]],
    });
    drawOpening(doc, title, client, ORDERED_INTRO);
    drawPricedProducts(doc, products);
    drawSum(doc, sum, vatPercent, TOTAL_WIDTH);
    if (deliveryAddress !== null) drawDeliveryAddress(doc, deliveryAddress);
    if (comment !== null) {
      write(font(doc, TEXT, SIZE.text), comment, LEFT, doc.y, { width: WIDTH });
      doc.y += PRODUCT_GAP;
    }
    drawClosing(doc, ORDERED_CLOSING, manager);
  });
}
