// Whose models a search or the catalogue reads (decisions 2026-11-30): the suppliers' by default, as before stage 8, the
// competitors', or both. The search takes it among its filters, so the journal and the grades keep it with them; the
// catalogue at the top of its body (src/catalog/request.ts).
import { Prisma } from "../generated/prisma/client.js";

export const SOURCE_SCOPES = ["suppliers", "competitors", "all"] as const;
export type SourceScope = (typeof SOURCE_SCOPES)[number];
export const DEFAULT_SCOPE: SourceScope = "suppliers";

export function isSourceScope(value: string): value is SourceScope {
  return (SOURCE_SCOPES as readonly string[]).includes(value);
}

// Literals, as the search's filter was before stage 8b: the planner sees which kind
const KIND_FILTERS: Record<Exclude<SourceScope, "all">, Prisma.Sql> = {
  suppliers: Prisma.sql`s.kind = 'supplier'`, competitors: Prisma.sql`s.kind = 'competitor'`,
};

// On source s: none for all
export function scopeFilters(scope: SourceScope): Prisma.Sql[] {
  return scope === "all" ? [] : [KIND_FILTERS[scope]];
}
