-- The text index's graph built from a wider candidate list: ef_construction 200 instead of pgvector's default 64; the
-- next migration rebuilds it. Why: on prod 2026-12-08, 18 of 19,130 text vectors could not be reached through the index
-- even by their own vector, Anda AP781260 among them (the first of the exact list for "Bavary mug"), so no search with
-- no filter could list them by their texts. A rebuild with the same parameters only changes which: on the copy of prod
-- 7-9 unreachable (4 of active models); with 200, 2-3 (0-1 active) in three builds, the index as large and a search as
-- fast; locally a build takes 14 s with 200 against 6 s with 64 (docs/integrations.md, «Пошук»). A reloption only: no
-- row changes, and every later insert into the index (the embeddings run) builds with it too. Locks: ACCESS EXCLUSIVE
-- on the index, so it waits for every transaction that read text_embedding (a search, the embeddings run) and queues the
-- next behind it, for at most lock_timeout 5 s as in the neighbouring migrations. Past it the migration fails and stays
-- marked failed: `prisma migrate resolve --rolled-back 20261209000000_text_index_build_params` and deploy again. Reset
-- at the end for the CONCURRENTLY rebuild after it (as 20261130212959_reset_lock_timeout).
SET lock_timeout = '5s';

ALTER INDEX "text_embedding_gemini_1536_hnsw" SET (ef_construction = 200);

RESET lock_timeout;
