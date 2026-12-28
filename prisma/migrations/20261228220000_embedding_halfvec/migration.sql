-- The photo and text vectors in half precision: halfvec (2 bytes a number) instead of vector (4), so the database takes
-- less of the memory it has to fit in (docs/deployment.md, «Пам'ять бази»). The search already compared halfvec casts of
-- both sides, so its distances stay the same to the last digit; an index list can differ by a row, as its graph is new.
-- NOT additive, the owner's decision 2026-12-28 (docs/decisions.md): the full precision goes with the old tables and
-- stays only in the dump the deploy takes before this. An older image works on: pgvector casts the vector it writes to
-- halfvec by itself, and its reads cast the column as before.
-- How: copies beside the tables, their indexes built, then the names swapped, all in one transaction. The search reads
-- the old tables until the swap; writes of new vectors wait for the commit. A failure leaves everything as it was:
-- `prisma migrate resolve --rolled-back 20261228220000_embedding_halfvec` and deploy again. No BEGIN and COMMIT here:
-- the file is sent whole, so it is one transaction without them, and with them Prisma loses the error that ended it.
-- Time and room (local, the copy of prod of 2026-12-01 with 205 thousand photo vectors; prod now has about 331): 2
-- minutes, nearly all of it the photo index; 3135 MB of database before, 2250 after, 1.8 GB more until the commit.

-- The import and the embeddings run write under short locks; past this the migration fails and rolls back
SET LOCAL lock_timeout = '5s';
-- The photo index's graph (about 3.7 kB a vector) in memory, or its build slows down several times. Without parallel
-- workers: theirs would lie in /dev/shm, smaller than that.
SET LOCAL maintenance_work_mem = '1536MB';
SET LOCAL max_parallel_maintenance_workers = 0;

-- Reads go on, writes wait: no vector is lost between the copy and the swap
LOCK TABLE "photo_embedding", "text_embedding" IN SHARE MODE;

-- LIKE keeps the names of the NOT NULL and CHECK constraints
CREATE TABLE "photo_embedding_half" (LIKE "photo_embedding" INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE "photo_embedding_half" ALTER COLUMN "embedding" TYPE halfvec;
INSERT INTO "photo_embedding_half" ("photo_id", "embedding_model", "embedding", "image_sha256", "created_at")
  SELECT "photo_id", "embedding_model", "embedding"::halfvec, "image_sha256", "created_at" FROM "photo_embedding";

CREATE TABLE "text_embedding_half" (LIKE "text_embedding" INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE "text_embedding_half" ALTER COLUMN "embedding" TYPE halfvec;
INSERT INTO "text_embedding_half" ("model_id", "embedding_model", "embedding", "text_hash", "updated_at")
  SELECT "model_id", "embedding_model", "embedding"::halfvec, "text_hash", "updated_at" FROM "text_embedding";

-- The indexes as they were (migrations embeddings, search_index_*, text_index_build_params)
ALTER TABLE "photo_embedding_half" ADD CONSTRAINT "photo_embedding_half_pkey" PRIMARY KEY ("photo_id", "embedding_model");
CREATE INDEX "photo_embedding_half_image_idx" ON "photo_embedding_half" ("embedding_model", "image_sha256");
CREATE INDEX "photo_embedding_half_gemini" ON "photo_embedding_half"
  USING hnsw (("embedding"::halfvec(1536)) halfvec_cosine_ops)
  WHERE "embedding_model" = 'gemini-embedding-2/1536';
CREATE INDEX "photo_embedding_half_voyage" ON "photo_embedding_half"
  USING hnsw (("embedding"::halfvec(1024)) halfvec_cosine_ops)
  WHERE "embedding_model" = 'voyage-multimodal-3.5/1024';

ALTER TABLE "text_embedding_half" ADD CONSTRAINT "text_embedding_half_pkey" PRIMARY KEY ("model_id", "embedding_model");
CREATE INDEX "text_embedding_half_gemini" ON "text_embedding_half"
  USING hnsw (("embedding"::halfvec(1536)) halfvec_cosine_ops) WITH (ef_construction = 200)
  WHERE "embedding_model" = 'gemini-embedding-2/1536';
CREATE INDEX "text_embedding_half_voyage" ON "text_embedding_half"
  USING hnsw (("embedding"::halfvec(1024)) halfvec_cosine_ops)
  WHERE "embedding_model" = 'voyage-multimodal-3.5/1024';

ANALYZE "photo_embedding_half";
ANALYZE "text_embedding_half";

-- The swap waits for the searches under way (each at most 5 s) and holds the next ones for a moment. Dropping a table
-- with a foreign key locks the table it points to as well, hence all four, in the order the photo lists take them.
SET LOCAL lock_timeout = '15s';
LOCK TABLE "photo_embedding", "text_embedding", "photo", "product_model" IN ACCESS EXCLUSIVE MODE;
DROP TABLE "photo_embedding", "text_embedding";

-- Only now, though they read both tables (a fraction of a second): a foreign key added earlier would lock photo against
-- the embeddings run ranking its photos, which reads the old photo_embedding meanwhile, and the swap would deadlock
ALTER TABLE "photo_embedding_half" ADD CONSTRAINT "photo_embedding_photo_id_fkey"
  FOREIGN KEY ("photo_id") REFERENCES "photo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "text_embedding_half" ADD CONSTRAINT "text_embedding_model_id_fkey"
  FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "photo_embedding_half" RENAME TO "photo_embedding";
ALTER INDEX "photo_embedding_half_pkey" RENAME TO "photo_embedding_pkey";
ALTER INDEX "photo_embedding_half_image_idx" RENAME TO "photo_embedding_embedding_model_image_sha256_idx";
ALTER INDEX "photo_embedding_half_gemini" RENAME TO "photo_embedding_gemini_1536_hnsw";
ALTER INDEX "photo_embedding_half_voyage" RENAME TO "photo_embedding_voyage_1024_hnsw";

ALTER TABLE "text_embedding_half" RENAME TO "text_embedding";
ALTER INDEX "text_embedding_half_pkey" RENAME TO "text_embedding_pkey";
ALTER INDEX "text_embedding_half_gemini" RENAME TO "text_embedding_gemini_1536_hnsw";
ALTER INDEX "text_embedding_half_voyage" RENAME TO "text_embedding_voyage_1024_hnsw";
