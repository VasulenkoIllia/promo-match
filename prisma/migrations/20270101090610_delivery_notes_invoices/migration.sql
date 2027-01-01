-- Stage 10, step 5 (docs/integrations.md, «Накладні» and «Рахунки й оплати»; owner's decisions 2027-01-01): the delivery
-- notes of an order, its invoice after the delivery and what the client has paid of it. Additive: three new, empty tables;
-- no existing column, index or row changes. Their numbers come from the series delivery_note and invoice, which migration
-- client_document_settings made.
-- Locks: the foreign keys take SHARE ROW EXCLUSIVE on client_order and order_confirmation for a moment, without a scan:
-- both are small and written by hand alone; the wait is bounded by lock_timeout and the migration rolls back past it.
-- Rollback: the image of before knows none of the tables and works beside them.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "delivery_note" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "confirmation_id" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_note_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma, as every CHECK below
    CONSTRAINT "delivery_note_number_check" CHECK ("number" <> ''),
    CONSTRAINT "delivery_note_pdf_check" CHECK (octet_length("pdf") BETWEEN 1 AND 33554432)
);

-- CreateTable
CREATE TABLE "invoice" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "delivery_note_id" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "due_on" DATE NOT NULL,
    "gross" DECIMAL(14,2) NOT NULL,
    "content" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_number_check" CHECK ("number" <> ''),
    CONSTRAINT "invoice_due_on_check" CHECK ("due_on" >= "issued_on"),
    CONSTRAINT "invoice_gross_check" CHECK ("gross" >= 0),
    CONSTRAINT "invoice_pdf_check" CHECK (octet_length("pdf") BETWEEN 1 AND 33554432)
);

-- CreateTable
CREATE TABLE "invoice_payment" (
    "id" SERIAL NOT NULL,
    "invoice_id" INTEGER NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "paid_on" DATE NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_payment_pkey" PRIMARY KEY ("id"),
    -- The bounds of src/invoices/request.ts
    CONSTRAINT "invoice_payment_amount_check" CHECK ("amount" > 0),
    CONSTRAINT "invoice_payment_note_check" CHECK (char_length("note") BETWEEN 1 AND 500)
);

-- CreateIndex
CREATE UNIQUE INDEX "delivery_note_number_key" ON "delivery_note"("number");

-- CreateIndex
CREATE INDEX "delivery_note_order_id_idx" ON "delivery_note"("order_id");

-- CreateIndex
CREATE INDEX "delivery_note_confirmation_id_idx" ON "delivery_note"("confirmation_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_number_key" ON "invoice"("number");

-- CreateIndex
CREATE INDEX "invoice_order_id_idx" ON "invoice"("order_id");

-- CreateIndex
CREATE INDEX "invoice_delivery_note_id_idx" ON "invoice"("delivery_note_id");

-- CreateIndex
CREATE INDEX "invoice_payment_invoice_id_idx" ON "invoice_payment"("invoice_id");

-- The order before its documents, as the app locks them: the other way round a change going on would end in a deadlock
-- AddForeignKey
ALTER TABLE "delivery_note" ADD CONSTRAINT "delivery_note_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "client_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "client_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_note" ADD CONSTRAINT "delivery_note_confirmation_id_fkey" FOREIGN KEY ("confirmation_id") REFERENCES "order_confirmation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_delivery_note_id_fkey" FOREIGN KEY ("delivery_note_id") REFERENCES "delivery_note"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_payment" ADD CONSTRAINT "invoice_payment_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
