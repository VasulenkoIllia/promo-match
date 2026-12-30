// What «Постачальники і конкуренти» shows, kept in the page's address: the tab, and the competitor whose settings are
// open. So a link opens the same, and Back returns to what was shown before. Pure.
export type SuppliersTab = "suppliers" | "competitors";

export interface SuppliersView {
  tab: SuppliersTab;
  // The code of the competitor whose panel is open; only on its own tab
  competitor: string | null;
}

const KEYS = { tab: "tab", competitor: "competitor" } as const;

// The suppliers for an address with no tab, or one the page does not know
export function suppliersViewOf(params: URLSearchParams): SuppliersView {
  if (params.get(KEYS.tab) !== "competitors") return { tab: "suppliers", competitor: null };
  return { tab: "competitors", competitor: params.get(KEYS.competitor) || null };
}

export function suppliersParamsOf({ tab, competitor }: SuppliersView): URLSearchParams {
  const params = new URLSearchParams();
  if (tab === "suppliers") return params;
  params.set(KEYS.tab, tab);
  if (competitor) params.set(KEYS.competitor, competitor);
  return params;
}
