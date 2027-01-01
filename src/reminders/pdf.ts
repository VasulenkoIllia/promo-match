// The PDF of a reminder (docs/integrations.md, «Нагадування про оплату»): drawn from its content alone (src/reminders/content.ts),
// on the paper all the documents share (src/documents/paper.ts).
import { dayText, moneyText } from "../documents/german.js";
import { type Column, drawClosing, drawHead, drawOpening, drawRow, PRODUCT_GAP, renderPaper, WIDTH } from "../documents/paper.js";
import { TOTAL_WIDTH } from "../documents/product-table.js";
import { reminderName, type ReminderContent } from "./content.js";

// As the client's samples have them, the same at every level, until the texts of step 8
const INTRO = "sicherlich haben Sie unsere Rechnung in Ihrem Postfach übersehen. Daher bitten wir Sie höflichst, die ausstehenden Forderungen schnellstmöglich zu begleichen.";
const CLOSING = ["Sofern Sie zwischenzeitlich die Zahlung veranlasst haben, bitten wir Sie, dieses Schreiben als gegenstandslos zu betrachten."];

const COLUMNS: Column[] = [{ title: "", width: WIDTH - TOTAL_WIDTH, isLeft: true }, { title: "", width: TOTAL_WIDTH }];

export interface ReminderPaper {
  // null: a preview, which has none
  number: string | null;
  // YYYY-MM-DD
  issuedOn: string;
  content: ReminderContent;
}

export function renderReminder({ number, issuedOn, content }: ReminderPaper): Promise<Buffer> {
  const { seller, client, clientNumber, manager, invoiceNumber, level, gross, paid, left } = content;
  const title = `${reminderName(level)}${number === null ? " (Entwurf)" : ""} - Rechnung Nr. ${invoiceNumber}`;
  return renderPaper(title, seller, (doc) => {
    drawHead(doc, {
      seller, client, portrait: null,
      details: [["Rechnungs-Nr.", number ?? "Entwurf"], ["Datum", dayText(issuedOn)], ["Ihre Kundennummer", clientNumber], ["Ihr Ansprechpartner", manager]],
    });
    drawOpening(doc, title, client, INTRO);
    drawRow(doc, COLUMNS, ["Gesamtbetrag der Rechnung", moneyText(gross)], { isBand: true });
    drawRow(doc, COLUMNS, ["Bereits geleistete Zahlung", moneyText(paid)]);
    drawRow(doc, COLUMNS, ["Verbleibende Restforderung", moneyText(left)], { isBold: true, isBand: true });
    doc.y += PRODUCT_GAP;
    drawClosing(doc, CLOSING, manager);
  });
}
