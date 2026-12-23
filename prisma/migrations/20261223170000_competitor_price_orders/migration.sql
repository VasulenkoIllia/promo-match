-- A competitor's prices collected on request (docs/integrations.md, «Збір цін на запит», owner's decision 2026-12-23):
-- the orders sent to the collection service and the price grids it collected. Additive: two new, empty tables; no
-- existing column, index or row changes. Locks: each foreign key to product_model takes SHARE ROW EXCLUSIVE on it for a
-- moment, without a scan; an import writing models holds row locks in an open transaction, so the wait is bounded by
-- lock_timeout and the migration rolls back past it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "competitor_price_order" (
    "id" SERIAL NOT NULL,
    "model_id" INTEGER NOT NULL,
    "idempotency_key" UUID NOT NULL,
    "quantities" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "is_site_quantities" BOOLEAN NOT NULL,
    "print_options" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "max_age_seconds" INTEGER NOT NULL,
    "service_order_id" INTEGER,
    "snapshot_id" INTEGER,
    "error_code" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "competitor_price_order_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma: an order asks for a quantity at least, and one that is over has prices or a reason, never both
    CONSTRAINT "competitor_price_order_quantities_check" CHECK ("is_site_quantities" OR cardinality("quantities") > 0),
    CONSTRAINT "competitor_price_order_end_check" CHECK (
        CASE WHEN "finished_at" IS NULL THEN "snapshot_id" IS NULL AND "error_code" IS NULL
        ELSE ("snapshot_id" IS NULL) <> ("error_code" IS NULL) END
    )
);

-- CreateTable
CREATE TABLE "competitor_price_snapshot" (
    "id" SERIAL NOT NULL,
    "model_id" INTEGER NOT NULL,
    "service_snapshot_id" INTEGER NOT NULL,
    "collected_at" TIMESTAMPTZ NOT NULL,
    "is_complete" BOOLEAN NOT NULL,
    "grid" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitor_price_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "competitor_price_order_idempotency_key_key" ON "competitor_price_order"("idempotency_key");

-- CreateIndex
CREATE INDEX "competitor_price_order_model_id_created_at_idx" ON "competitor_price_order"("model_id", "created_at");

-- CreateIndex
CREATE INDEX "competitor_price_order_snapshot_id_idx" ON "competitor_price_order"("snapshot_id");

-- One order of a product at a time, whoever asks: two presses at once make one. Partial, so not modelled by Prisma; it
-- is also what the app's timer reads the open orders by.
CREATE UNIQUE INDEX "competitor_price_order_open_key" ON "competitor_price_order"("model_id") WHERE "finished_at" IS NULL;

-- CreateIndex
CREATE UNIQUE INDEX "competitor_price_snapshot_model_id_collected_at_key" ON "competitor_price_snapshot"("model_id", "collected_at");

-- AddForeignKey
ALTER TABLE "competitor_price_order" ADD CONSTRAINT "competitor_price_order_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_price_order" ADD CONSTRAINT "competitor_price_order_snapshot_id_fkey" FOREIGN KEY ("snapshot_id") REFERENCES "competitor_price_snapshot"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_price_snapshot" ADD CONSTRAINT "competitor_price_snapshot_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
