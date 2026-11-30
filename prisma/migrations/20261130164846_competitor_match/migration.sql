-- Pairs of a competitor's product and a supplier's model (docs/integrations.md, «Конкуренти», decisions 2026-11-30).
-- Additive: a new enum and an empty table with its index and two foreign keys to product_model. Locks: each foreign key
-- takes SHARE ROW EXCLUSIVE on product_model for a moment; an import writing models holds row locks in an open
-- transaction, so the wait is bounded by lock_timeout and the migration rolls back past it.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "match_method" AS ENUM ('code');

-- CreateTable
CREATE TABLE "competitor_match" (
    "competitor_model_id" INTEGER NOT NULL,
    "model_id" INTEGER NOT NULL,
    "method" "match_method" NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitor_match_pkey" PRIMARY KEY ("competitor_model_id","model_id")
);

-- CreateIndex
CREATE INDEX "competitor_match_model_id_idx" ON "competitor_match"("model_id");

-- AddForeignKey
ALTER TABLE "competitor_match" ADD CONSTRAINT "competitor_match_competitor_model_id_fkey" FOREIGN KEY ("competitor_model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_match" ADD CONSTRAINT "competitor_match_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
