-- «Порівняння цін», stage 1 (docs/integrations.md; owner's decisions 2026-12-29): the comparisons users put together and
-- their products. Additive: two new, empty tables; no existing column, index or row changes. Locks: the foreign key to
-- product_model takes SHARE ROW EXCLUSIVE on it for a moment, without a scan; an import writing models holds row locks
-- in an open transaction, so the wait is bounded by lock_timeout and the migration rolls back past it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "price_comparison" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "quantities" INTEGER[] NOT NULL,
    "competitors" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_comparison_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma: 1 to 5 run sizes, each from a piece up (a NULL among them fails the second check too)
    CONSTRAINT "price_comparison_quantities_check" CHECK (cardinality("quantities") BETWEEN 1 AND 5),
    CONSTRAINT "price_comparison_quantity_check" CHECK (array_position("quantities", NULL) IS NULL AND 1 <= ALL ("quantities"))
);

-- CreateTable
CREATE TABLE "price_comparison_item" (
    "comparison_id" INTEGER NOT NULL,
    "model_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "price_comparison_item_pkey" PRIMARY KEY ("comparison_id","model_id")
);

-- CreateIndex
CREATE INDEX "price_comparison_item_model_id_idx" ON "price_comparison_item"("model_id");

-- AddForeignKey
ALTER TABLE "price_comparison_item" ADD CONSTRAINT "price_comparison_item_comparison_id_fkey" FOREIGN KEY ("comparison_id") REFERENCES "price_comparison"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_comparison_item" ADD CONSTRAINT "price_comparison_item_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
