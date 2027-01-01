import admin from "./en/admin.json";
import catalog from "./en/catalog.json";
import comparisons from "./en/comparisons.json";
import confirmations from "./en/confirmations.json";
import deliveryNotes from "./en/delivery-notes.json";
import documents from "./en/documents.json";
import errors from "./en/errors.json";
import invoices from "./en/invoices.json";
import offers from "./en/offers.json";
import orders from "./en/orders.json";
import own from "./en/own.json";
import search from "./en/search.json";
import shell from "./en/shell.json";
import suppliers from "./en/suppliers.json";

// The screen's own strings in English, the same files and keys as Ukrainian's (src/i18n/uk.ts); loaded as a chunk of its
// own when the interface turns English (app/i18n.ts)
export const en = { ...shell, ...errors, ...search, ...own, ...catalog, ...comparisons, ...suppliers, ...admin, ...documents, ...orders, ...offers, ...confirmations, ...deliveryNotes, ...invoices };
