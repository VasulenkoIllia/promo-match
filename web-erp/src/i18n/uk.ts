import admin from "./uk/admin.json";
import catalog from "./uk/catalog.json";
import comparisons from "./uk/comparisons.json";
import confirmations from "./uk/confirmations.json";
import deliveryNotes from "./uk/delivery-notes.json";
import documents from "./uk/documents.json";
import errors from "./uk/errors.json";
import invoices from "./uk/invoices.json";
import offers from "./uk/offers.json";
import orders from "./uk/orders.json";
import own from "./uk/own.json";
import search from "./uk/search.json";
import shell from "./uk/shell.json";
import suppliers from "./uk/suppliers.json";

// The screen's own strings in Ukrainian, the default and fallback language: one namespace "app" made of sections, a file
// per area so that no two areas edit one file. Every other language has the same files and keys (src/i18n/en.ts,
// app/i18n-resources.test.ts).
export const uk = { ...shell, ...errors, ...search, ...own, ...catalog, ...comparisons, ...suppliers, ...admin, ...documents, ...orders, ...offers, ...confirmations, ...deliveryNotes, ...invoices };
