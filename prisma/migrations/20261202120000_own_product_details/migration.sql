-- Stage 9, «Наш склад» (docs/integrations.md; owner's decision 2026-12-02): the own product gets a description, a
-- category of the shared list, the linked model whose photo it shows, an archive mark and the time of its last change.
-- Additive: new columns, nullable or with a constant default (no rewrite: own_product holds a handful of rows), an
-- index and a foreign key. Locks: the foreign key takes SHARE ROW EXCLUSIVE on category (about a hundred rows) for a
-- moment; the categories' sync waits at most for that. No foreign key on cover_model_id: one to product_model would
-- hold that table during an import, and the API takes only a model linked to the product.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "own_product" ADD COLUMN     "category_id" INTEGER,
ADD COLUMN     "cover_model_id" INTEGER,
ADD COLUMN     "description" TEXT,
ADD COLUMN     "is_archived" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateIndex
CREATE INDEX "own_product_category_id_idx" ON "own_product"("category_id");

-- AddForeignKey
ALTER TABLE "own_product" ADD CONSTRAINT "own_product_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
