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

const PAGE_RULES = new Map<string, PageRule>([
  // V2389/A-11 lives at v2389a-11.html, P762.649 at p762649.html. The German site, as the catalogue is read from it
  // (owner's decision 2026-11-23): 30 of 31 variants opened on 2026-11-23, the English and Polish sites 29, short of
  // an HE code only the German one has.
  ["axpol", (_model, { sku }) => `https://axpol.com/de/search/${encodeURIComponent(sku.toLowerCase().replaceAll(/[./]/g, ""))}.html`],
  // Without a region the site picks one and adds the category path
  ["midocean", (_model, { sku, externalId }) => (externalId
    ? `https://www.midocean.com/${encodeURIComponent(sku.toLowerCase())}-zid${encodeURIComponent(externalId)}` : null)],
  // The eu shop (owner's decisions 2026-12-01) by a search: its product address is made of the name and differs per
  // language, so none can be built from the code. The search sends to the page in the visitor's language (Spanish on a
  // first visit); `___store` in the link ends at a 404. Four-digit codes by the ERP number: 197 of 200 opened their
  // page at once (by the code 26 of 40, most of the rest a list), 3 another product, as the shop has none of them and its
  // search takes a near number
  ["makito", (model) => `https://www.makito.eu/es/catalogsearch/result/?q=${encodeURIComponent(makitoSearchTerm(model))}`],
  // A page per variant (article_id), the German region in English as the stock is the German one; 15 of 15 opened
  ["inspirion", (_model, { sku }) => `https://www.inspirion.eu/de-en/product/${encodeURIComponent(sku)}`],
  // Macma and Easy Gifts, one shop system (owner's decision 2026-12-02): a product's address is the site's own number,
  // which no feed gives, so the English site's search by the variant's code. It gives a list, not the page: one card of
  // the product for 197 of 199 Macma variants and 193 of 199 Easy Gifts ones, the rest mostly gone from the site (German
  // sites; the English ones the same on 40 of each)
  ["macma", (_model, { sku }) => `https://en.macma.de/search.php?dosearch=1&query=${encodeURIComponent(sku)}`],
  ["easygifts", (_model, { sku }) => `https://en.easygifts.de/search.php?dosearch=1&query=${encodeURIComponent(sku)}`],
]);

// null: a source with no such rule, or a variant the rule cannot name
export function supplierPageUrl(sourceCode: string, model: PagedModel, variant: PagedVariant): string | null {
  return PAGE_RULES.get(sourceCode)?.(model, variant) ?? null;
}
