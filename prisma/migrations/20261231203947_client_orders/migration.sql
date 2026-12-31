-- Stage 10, step 2 (docs/integrations.md, «Замовлення»; owner's decisions 2026-12-31): the orders of the clients, their
-- products and the quantities with their costs and prices. Additive: three new, empty tables and an enum; no existing column,
-- index or row changes. Locks: the foreign keys take SHARE ROW EXCLUSIVE on client, own_product and variant for a moment,
-- without a scan; an import writing variants holds row locks in an open transaction, so the wait is bounded by lock_timeout
-- and the migration rolls back past it.
-- Rollback: the image of before knows none of these tables and works beside them.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "client_order_status" AS ENUM ('open', 'done', 'cancelled');

-- CreateTable
CREATE TABLE "client_order" (
    "id" SERIAL NOT NULL,
    "client_id" INTEGER NOT NULL,
    "status" "client_order_status" NOT NULL DEFAULT 'open',
    "vat_percent" DECIMAL(5,2) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_order_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma, as every CHECK below: the bounds of src/orders/request.ts
    CONSTRAINT "client_order_vat_percent_check" CHECK ("vat_percent" BETWEEN 0 AND 100)
);

-- CreateTable
CREATE TABLE "client_order_item" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "own_product_id" INTEGER,
    "variant_id" INTEGER,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "supplier_name" TEXT,
    "sku" TEXT,
    "color" TEXT,
    "size" TEXT,
    "photo_url" TEXT,
    "thumb_sha256" TEXT,
    "discount_percent" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_order_item_pkey" PRIMARY KEY ("id"),
    -- Of our stock, of a supplier's catalogue, or both
    CONSTRAINT "client_order_item_product_check" CHECK ("own_product_id" IS NOT NULL OR "variant_id" IS NOT NULL),
    CONSTRAINT "client_order_item_discount_percent_check" CHECK ("discount_percent" BETWEEN 0 AND 100)
);

-- CreateTable
CREATE TABLE "client_order_quantity" (
    "id" SERIAL NOT NULL,
    "item_id" INTEGER NOT NULL,
    "quantity" INTEGER NOT NULL,
    "list_price" DECIMAL(12,4),
    "list_currency" CHAR(3),
    "list_minimum" INTEGER,
    "list_read_at" TIMESTAMPTZ,
    "purchase_price" DECIMAL(12,4),
    "print_cost" DECIMAL(12,4) NOT NULL DEFAULT 0,
    "other_cost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "markup_percent" DECIMAL(6,2),
    "net_price" DECIMAL(12,2),

    CONSTRAINT "client_order_quantity_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "client_order_quantity_quantity_check" CHECK ("quantity" BETWEEN 1 AND 1000000),
    CONSTRAINT "client_order_quantity_list_price_check" CHECK (("list_price" IS NULL) = ("list_currency" IS NULL) AND "list_price" >= 0),
    CONSTRAINT "client_order_quantity_list_minimum_check" CHECK ("list_minimum" >= 1),
    CONSTRAINT "client_order_quantity_costs_check" CHECK ("purchase_price" >= 0 AND "print_cost" >= 0 AND "other_cost" >= 0),
    -- What the user set is one of the two; the other is computed (src/orders/pricing.ts)
    CONSTRAINT "client_order_quantity_price_check" CHECK (num_nonnulls("markup_percent", "net_price") <= 1),
    CONSTRAINT "client_order_quantity_markup_percent_check" CHECK ("markup_percent" BETWEEN 0 AND 1000),
    CONSTRAINT "client_order_quantity_net_price_check" CHECK ("net_price" >= 0)
);

-- CreateIndex
CREATE INDEX "client_order_client_id_idx" ON "client_order"("client_id");

-- CreateIndex
CREATE INDEX "client_order_item_order_id_idx" ON "client_order_item"("order_id");

-- CreateIndex
CREATE INDEX "client_order_item_own_product_id_idx" ON "client_order_item"("own_product_id");

-- CreateIndex
CREATE INDEX "client_order_item_variant_id_idx" ON "client_order_item"("variant_id");

-- CreateIndex
CREATE UNIQUE INDEX "client_order_quantity_item_id_quantity_key" ON "client_order_quantity"("item_id", "quantity");

-- AddForeignKey
ALTER TABLE "client_order" ADD CONSTRAINT "client_order_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "client"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_item" ADD CONSTRAINT "client_order_item_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "client_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_item" ADD CONSTRAINT "client_order_item_own_product_id_fkey" FOREIGN KEY ("own_product_id") REFERENCES "own_product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_item" ADD CONSTRAINT "client_order_item_variant_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "variant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_order_quantity" ADD CONSTRAINT "client_order_quantity_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "client_order_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
