// The page of a product on its supplier's site. No feed gives one (every value of every feed read on 2026-11-01,
// docs/integrations.md, «Сторінка товару»): the addresses follow the sites' own rule, which no supplier promises.
// Only built here and opened by a person: the sites are not read.

export interface PagedModel {
  code: string;
  // Makito's ERP number (ref)
  externalId: string | null;
}

export interface PagedVariant {
  sku: string;
  // Midocean's variant_id
  externalId: string | null;
}

type PageRule = (model: PagedModel, variant: PagedVariant) => string | null;

const FOUR_DIGITS = /^\d{4}$/;

// A four-digit Makito code is found inside longer ones and gives a list, its ERP number (the code with a 1 in front,
// shown on the page as «Referencia ERP») sends straight to the page. The longer codes are their ERP numbers already;
// 2008C's (12008C) opens another product, so a code of another form keeps itself.
function makitoSearchTerm({ code, externalId }: PagedModel): string {
  return FOUR_DIGITS.test(code) && externalId === `1${code}` ? externalId : code;
}

// Every link goes to the German site (managers' feedback 2026-12-02); the rules new on 2026-12-06 were checked that day
// on random variants of the local database (counts below)
const PAGE_RULES = new Map<string, PageRule>([
  // V2389/A-11 lives at v2389a-11.html, P762.649 at p762649.html. The German site, as the catalogue is read from it
  // (owner's decision 2026-11-23): 30 of 31 variants opened on 2026-11-23, the English and Polish sites 29, short of
  // an HE code only the German one has.
  ["axpol", (_model, { sku }) => `https://axpol.com/de/search/${encodeURIComponent(sku.toLowerCase().replaceAll(/[./]/g, ""))}.html`],
  // The German region in German: 20 of 20 opened, a garment's size may move to a neighbouring one of the same colour
  ["midocean", (_model, { sku, externalId }) => (externalId
    ? `https://www.midocean.com/germany/de/eur/${encodeURIComponent(sku.toLowerCase())}-zid${encodeURIComponent(externalId)}` : null)],
  // The eu shop (owner's decisions 2026-12-01) by a search: its product address is made of the name and differs per
  // language, so none can be built from the code. The German store by its path, cookies or not: 29 of 30 opened their
  // page at once, 1 a list; `___store` in the link ends at a 404. Four-digit codes by the ERP number: 197 of 200
  // opened their page at once (by the code 26 of 40, most of the rest a list), 3 another product, as the shop has none
  // of them and its search takes a near number
  ["makito", (model) => `https://www.makito.eu/de/catalogsearch/result/?q=${encodeURIComponent(makitoSearchTerm(model))}`],
  // A page per variant (article_id), the German region in German; 20 of 20 opened, an unknown article is a 404
  ["inspirion", (_model, { sku }) => `https://www.inspirion.eu/de-de/product/${encodeURIComponent(sku)}`],
  // A page per variant code, the size included (AP4729-06_L); 39 of 40 opened, 1 a 404
  ["anda", (_model, { sku }) => `https://andapresent.com/de/de/products/${encodeURIComponent(sku)}`],
  // The shop is bluecollection.gifts (bluecollection.eu has the photos only). The variant's index sends to its model's
  // page with that colour chosen (16225-02 to 16225.html?color=51); all of 40 exist
  ["bluecollection", (_model, { sku }) => `https://bluecollection.gifts/de/${encodeURIComponent(sku)}.html`],
  // Macma and Easy Gifts, one shop system (owner's decision 2026-12-02): a product's address is the site's own number,
  // which no feed gives, so the German site's search by the variant's code. It gives a list, not the page: one card of
  // the product for 197 of 199 Macma variants and 193 of 199 Easy Gifts ones, the rest mostly gone from the site
  ["macma", (_model, { sku }) => `https://macma.de/search.php?dosearch=1&query=${encodeURIComponent(sku)}`],
  ["easygifts", (_model, { sku }) => `https://easygifts.de/search.php?dosearch=1&query=${encodeURIComponent(sku)}`],
  // PF Concept (managers' feedback 2026-12-14): a product's address is made of its English name, so the German store's
  // search by the variant's code, which opens the model's page with that colour and size chosen: 18 of 20 random
  // variants on 2026-12-21, 2 a list of near codes. The site sends a visitor to the store of their country by IP (from
  // Ukraine ru_ru, whatever the browser's language), so the store the link names is where it starts, not where it ends.
  ["pfconcept", (_model, { sku }) => `https://www.pfconcept.com/de_de/catalogsearch/result/?q=${encodeURIComponent(sku)}`],
  // Stricker (2026-12-21): a product's page is /de/katalog/<German category>/<code>/ and another category sends to the
  // home page, so the German catalogue's search by the model's code: a list with that product, its page one click away.
  // The page shows every colour, so the variant adds nothing.
  ["stricker", ({ code }) => `https://www.stricker-europe.com/de/katalog/?q=${encodeURIComponent(code)}`],
]);

// null: a source with no such rule, or a variant the rule cannot name
export function supplierPageUrl(sourceCode: string, model: PagedModel, variant: PagedVariant): string | null {
  return PAGE_RULES.get(sourceCode)?.(model, variant) ?? null;
}
