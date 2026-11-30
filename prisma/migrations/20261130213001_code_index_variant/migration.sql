-- The exact match by a code, as 20261130213000_code_index_model (read there): SKUs whatever their case. Without it each
-- search with a code read every variant, about 70 ms on 104,446 variants (2026-11-30, local).
CREATE INDEX CONCURRENTLY "variant_lower_sku_idx" ON "variant" (lower("sku"));
