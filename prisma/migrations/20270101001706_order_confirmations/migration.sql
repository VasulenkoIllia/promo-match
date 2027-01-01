-- Stage 10, step 4 (docs/integrations.md, «Підтвердження»; owner's decisions 2027-01-01): the offer of an order its client
-- has agreed to, and the confirmations given of it. Additive: two new, empty tables; no existing column, index or row
-- changes. Their numbers come from the series order_confirmation, which migration client_document_settings made.
-- Locks: the foreign keys take SHARE ROW EXCLUSIVE on client_order and offer for a moment, without a scan: both are small
-- and written by hand alone; the wait is bounded by lock_timeout and the migration rolls back past it.
-- Rollback: the image of before knows neither table and works beside them.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "offer_approval" (
    "order_id" INTEGER NOT NULL,
    "offer_id" INTEGER NOT NULL,
    "quantities" INTEGER[] NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offer_approval_pkey" PRIMARY KEY ("order_id"),
    -- Not modelled by Prisma, as every CHECK below: one for each of the products an order holds, each as migration
    -- client_orders bounds it
    CONSTRAINT "offer_approval_quantities_check" CHECK (cardinality("quantities") BETWEEN 1 AND 50
        AND array_position("quantities", NULL) IS NULL AND 1 <= ALL ("quantities") AND 1000000 >= ALL ("quantities"))
);

-- CreateTable
CREATE TABLE "order_confirmation" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "offer_id" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "order_confirmation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "order_confirmation_number_check" CHECK ("number" <> ''),
    CONSTRAINT "order_confirmation_pdf_check" CHECK (octet_length("pdf") BETWEEN 1 AND 33554432)
);

-- CreateIndex
CREATE UNIQUE INDEX "offer_approval_offer_id_key" ON "offer_approval"("offer_id");

-- CreateIndex
CREATE UNIQUE INDEX "order_confirmation_number_key" ON "order_confirmation"("number");

-- CreateIndex
CREATE INDEX "order_confirmation_order_id_idx" ON "order_confirmation"("order_id");

-- CreateIndex
CREATE INDEX "order_confirmation_offer_id_idx" ON "order_confirmation"("offer_id");

-- The order before its offers, as the app locks them: the other way round a change going on would end in a deadlock
-- AddForeignKey
ALTER TABLE "offer_approval" ADD CONSTRAINT "offer_approval_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "client_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_confirmation" ADD CONSTRAINT "order_confirmation_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "client_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_approval" ADD CONSTRAINT "offer_approval_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_confirmation" ADD CONSTRAINT "order_confirmation_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
