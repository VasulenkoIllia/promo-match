-- The exact match by a code (src/search/store.ts, readCodeMatches), one of two: model codes whatever their case. Without
-- it each search with a code read every model, about 110 ms on 39,569 models with the competitors' (2026-11-30, local).
-- Additive. CONCURRENTLY does not block the import's writes, and runs outside a transaction only as the single statement
-- of its file, hence a migration per index. A failed build leaves an INVALID index of this name: DROP INDEX
-- CONCURRENTLY it, then `prisma migrate resolve --rolled-back` this migration and deploy again.
CREATE INDEX CONCURRENTLY "product_model_lower_code_idx" ON "product_model" (lower("code"));
