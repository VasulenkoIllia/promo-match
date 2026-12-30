-- «Порівняння цін»: any products in a comparison, changed in it alone (docs/integrations.md, «Порівняння цін»; owner's
-- decision 2026-12-30). Additive: a column with a constant default, which rewrites no row and leaves every product kept
-- so far shown with its pairs, and a new, empty table. Locks: price_comparison_item for a moment; the foreign key to
-- product_model takes SHARE ROW EXCLUSIVE on it for a moment, without a scan. An import writing models holds row locks in
-- an open transaction, so the wait is bounded by lock_timeout and the migration rolls back past it.
-- An earlier image reads neither: it shows each product with all its pairs, and removes one with its choices (CASCADE).
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "price_comparison_item" ADD COLUMN     "is_paired" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "price_comparison_offer" (
    "comparison_id" INTEGER NOT NULL,
    "item_model_id" INTEGER NOT NULL,
    "model_id" INTEGER NOT NULL,
    "is_shown" BOOLEAN NOT NULL,
    "decided_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_comparison_offer_pkey" PRIMARY KEY ("comparison_id","item_model_id","model_id")
);

-- CreateIndex
CREATE INDEX "price_comparison_offer_model_id_idx" ON "price_comparison_offer"("model_id");

-- AddForeignKey
ALTER TABLE "price_comparison_offer" ADD CONSTRAINT "price_comparison_offer_comparison_id_item_model_id_fkey" FOREIGN KEY ("comparison_id", "item_model_id") REFERENCES "price_comparison_item"("comparison_id", "model_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_comparison_offer" ADD CONSTRAINT "price_comparison_offer_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
