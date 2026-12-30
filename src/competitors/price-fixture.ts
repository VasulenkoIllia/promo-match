// The collection service's answers about prices on request, with invented data: for the tests of src/competitors/price-*.ts
// and collections-api.ts, and no real site's names or prices.
const EXTERNAL_ID = "1000001";
export const SOURCE = "source-a";

export const axis = (key: string, label: string, variants: [string, string][], type = key, normalized: object = {}) => ({
  key, type, group: "print_1", label,
  variants: variants.map(([variantKey, variantLabel]) => ({ key: variantKey, label: variantLabel, normalized })),
});

export const cell = (variant: Record<string, string>, quantity: number, unitPrice: string | null, reason = "not_at_quantity") => ({
  variant, quantity,
  price: unitPrice === null ? null : { unit_price: unitPrice, total: (Number(unitPrice) * quantity).toFixed(2), setup_total: null },
  unpriced: unitPrice === null ? { reason, site_text: null } : null,
});

// A cell whose price names its parts, sums of the whole run: the ones not given are not named by the site
export const partedCell = (variant: Record<string, string>, quantity: number, unitPrice: string, total: string, parts: object) => ({
  variant, quantity, unpriced: null,
  price: {
    unit_price: unitPrice, total, item_unit_price: null, item_total: null, print_unit_price: null, print_total: null, setup_total: null,
    shipping_total: null, other_components: [], list_total: null, ...parts,
  },
});

const FRONT = "Vorne (40x40mm)";

// Two kinds of printing by two quantities; "Vorne" twice under one colour, as two techniques at one position
export function gridAnswer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    grid_version: 1,
    scope: { quantities: [], site_quantities: true, axes: null },
    product: { url: "https://shop-a.example/p", name: "Testbecher", article_number: "7", sku: null, mpn: null, gtin: null },
    currency: "EUR", vat_included: false, vat_rate_percent: "19", setup_in_print_total: true,
    quantities: [{ quantity: 250, is_site_step: true, is_requested: false }, { quantity: 25, is_site_step: true, is_requested: false }],
    axes: [
      axis("print_option", "Drucken in", [["Unbedruckt", "Unbedruckt"], ["1 Farbe", "1 Farbe"]]),
      axis("print_position", "Druckposition", [[FRONT, FRONT], [`${FRONT} #2`, FRONT]]),
    ],
    cells: [
      cell({ print_option: "1 Farbe", print_position: `${FRONT} #2` }, 250, "3.30"),
      cell({ print_option: "1 Farbe", print_position: FRONT }, 25, null),
      cell({ print_option: "1 Farbe", print_position: FRONT }, 250, "3.10"),
      cell({ print_option: "Unbedruckt" }, 25, "2.60"),
      cell({ print_option: "Unbedruckt" }, 250, "2.40"),
    ],
    summary: { cells: 5, priced: 4, unpriced: { not_at_quantity: 1 } },
    ...overrides,
  };
}

// A grid of the axes other sites have: a group of articles, a surcharge of the site's own and no printing
export function choicesAnswer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return gridAnswer({
    axes: [
      axis("article", "Artikel", [["10.1", "rot, M (+3)"], ["10.9", "blau"]]),
      axis("surcharge.finishing", "Veredelung", [["ohne", "ohne"], ["matt", "matt"]], "product_option"),
    ],
    cells: [
      cell({ article: "10.1", "surcharge.finishing": "matt" }, 250, "3.10"),
      cell({ article: "10.1", "surcharge.finishing": "ohne" }, 250, "2.90"),
      cell({ article: "10.9" }, 250, null, "not_offered"),
    ],
    quantities: [{ quantity: 250, is_site_step: true, is_requested: false }],
    ...overrides,
  });
}

export function snapshotAnswer(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 9, kind: "price_grid", source: SOURCE, external_id: EXTERNAL_ID, run_id: 3, started_at: "2026-12-23T10:00:10Z",
    collected_at: "2026-12-23T10:02:00Z", is_complete: true, price_grid: gridAnswer(), ...overrides,
  };
}

export function collectionAnswer(target: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 41, kind: "price_grid", state: "running", created_at: "2026-12-23T10:00:00Z", finished_at: null,
    targets: [{
      source: SOURCE, external_id: EXTERNAL_ID, state: "collecting", snapshot_id: null, error: null, waiting: null,
      progress: { units_done: 48, units_expected: 120, units_expected_is_final: false },
      estimated_finish_at: "2026-12-23T10:09:10Z", ...target,
    }],
    ...overrides,
  };
}

export const doneAnswer = (target: Record<string, unknown> = {}): Record<string, unknown> =>
  collectionAnswer({ state: "done", snapshot_id: 9, estimated_finish_at: null, ...target },
    { state: "succeeded", finished_at: "2026-12-23T10:02:01Z" });

export const errorAnswer = (code: string, detailType?: string): Record<string, unknown> => ({
  error: {
    code, message: "text of the service", request_id: "r-1",
    details: detailType ? [{ location: ["body", "targets", 0], message: "text", type: detailType }] : [],
  },
});
