-- «Порівняння цін», stage 3 (docs/integrations.md, «Збір для порівняння»; owner's decisions 2026-12-29 and 2026-12-30):
-- the queue of «Зібрати всі ціни», a run and the competitors' pages it asks for. Additive: two new, empty tables; no
-- existing column, index or row changes, and an earlier image does not know them. Locks: the foreign keys take SHARE ROW
-- EXCLUSIVE on price_comparison, product_model and competitor_price_order for a moment, without a scan; an import writing
-- models holds row locks in an open transaction, so the wait is bounded by lock_timeout and the migration rolls back past it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "price_collection_run" (
    "id" SERIAL NOT NULL,
    "comparison_id" INTEGER NOT NULL,
    "quantities" INTEGER[] NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stopped_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "price_collection_run_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma: what an order may ask for (src/competitors/price-request.ts), so none of the run is refused for it
    CONSTRAINT "price_collection_run_quantities_check" CHECK (
        cardinality("quantities") BETWEEN 1 AND 10 AND array_position("quantities", NULL) IS NULL AND 1 <= ALL ("quantities")
    )
);

-- CreateTable
CREATE TABLE "price_collection_item" (
    "id" SERIAL NOT NULL,
    "run_id" INTEGER NOT NULL,
    "model_id" INTEGER NOT NULL,
    "order_id" INTEGER,
    "error_code" TEXT,
    "unanswered_orders" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "price_collection_item_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma: an item ends by its order, or without one, never both
    CONSTRAINT "price_collection_item_end_check" CHECK ("order_id" IS NULL OR "error_code" IS NULL)
);

-- CreateIndex
CREATE INDEX "price_collection_run_comparison_id_id_idx" ON "price_collection_run"("comparison_id", "id");

-- One run of a comparison at a time, whoever starts it: two presses at once make one. A stopped one no longer counts,
-- though its last orders are still being collected. Partial, so not modelled by Prisma.
CREATE UNIQUE INDEX "price_collection_run_open_key" ON "price_collection_run"("comparison_id")
    WHERE "stopped_at" IS NULL AND "finished_at" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "price_collection_item_order_id_key" ON "price_collection_item"("order_id");

-- CreateIndex
CREATE INDEX "price_collection_item_model_id_idx" ON "price_collection_item"("model_id");

-- CreateIndex
CREATE UNIQUE INDEX "price_collection_item_run_id_model_id_key" ON "price_collection_item"("run_id", "model_id");

-- AddForeignKey
ALTER TABLE "price_collection_run" ADD CONSTRAINT "price_collection_run_comparison_id_fkey" FOREIGN KEY ("comparison_id") REFERENCES "price_comparison"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_collection_item" ADD CONSTRAINT "price_collection_item_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "price_collection_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_collection_item" ADD CONSTRAINT "price_collection_item_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "price_collection_item" ADD CONSTRAINT "price_collection_item_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "competitor_price_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
