// The PDF of a delivery note, «Lieferschein» (docs/integrations.md, «Накладні»): drawn from DeliveryNoteContent alone, on
// the paper all the documents share (src/documents/paper.ts).
import { dayText, ORDERED_CLOSING, ORDERED_INTRO } from "../documents/german.js";
import { drawClosing, drawDeliveryAddress, drawHead, drawOpening, renderPaper } from "../documents/paper.js";
import { drawListedProducts } from "../documents/product-table.js";
import type { DeliveryNoteContent } from "./content.js";

export interface DeliveryNotePaper {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD
  issuedOn: string;
  content: DeliveryNoteContent;
}

export function renderDeliveryNote({ number, issuedOn, content }: DeliveryNotePaper): Promise<Buffer> {
  const { seller, client, manager, confirmationNumber, deliveryAddress, products } = content;
  const title = `${number === null ? "Lieferschein (Entwurf)" : `Lieferschein Nr. ${number}`} aus Auftragsbestätigung ${confirmationNumber}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait: null,
      details: [["Lieferschein-Nr.", number ?? "Entwurf"], ["Datum", dayText(issuedOn)], ["Ihr Ansprechpartner", manager]],
    });
    drawOpening(doc, title, client, ORDERED_INTRO);
    drawListedProducts(doc, products);
    if (deliveryAddress !== null) drawDeliveryAddress(doc, deliveryAddress);
    drawClosing(doc, ORDERED_CLOSING, manager);
  });
}
