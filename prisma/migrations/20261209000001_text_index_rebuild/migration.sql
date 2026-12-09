-- Rebuilds the text index with the parameters of 20261209000000_text_index_build_params (read there; a rebuild keeps
-- the index's reloptions). Until the new index is valid the old one serves the search, and the embeddings run's writes
-- to text_embedding go on. CONCURRENTLY runs outside a transaction only as the single statement of its file, and waits
-- for every transaction older than it, within the migrate step's 30 minutes (docs/deployment.md, «Як проходить деплой»).
-- A failed rebuild leaves an INVALID index beside a valid one: "text_embedding_gemini_1536_hnsw_ccnew" (_ccnew1 after a
-- retry) if it failed before the swap, beside the old index; "text_embedding_gemini_1536_hnsw_ccold" if after it, the
-- new index already valid under the old name. DROP INDEX CONCURRENTLY the invalid one, then `prisma migrate resolve
-- --rolled-back` this migration and deploy again.
REINDEX INDEX CONCURRENTLY "text_embedding_gemini_1536_hnsw";
