-- Stage 10, step 7 (docs/integrations.md, «Нагадування про оплату»; the client's papers of 2026-12-31, case 4): the
-- reminders of an invoice not paid in time. Additive: one new, empty table; no existing column, index or row changes.
-- A reminder has no series of numbers: its number is that of the invoice with the level after it.
-- Locks: the foreign key takes SHARE ROW EXCLUSIVE on invoice for a moment, without a scan: it is small and written by hand
-- alone; the wait is bounded by lock_timeout and the migration rolls back past it.
-- Rollback: the image of before does not know the table and works beside it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "payment_reminder" (
    "id" SERIAL NOT NULL,
    "invoice_id" INTEGER NOT NULL,
    "level" SMALLINT NOT NULL,
    "number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_reminder_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma, as every CHECK below
    CONSTRAINT "payment_reminder_level_check" CHECK ("level" >= 1),
    CONSTRAINT "payment_reminder_number_check" CHECK ("number" <> ''),
    CONSTRAINT "payment_reminder_pdf_check" CHECK (octet_length("pdf") BETWEEN 1 AND 33554432)
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_reminder_number_key" ON "payment_reminder"("number");

-- CreateIndex
CREATE UNIQUE INDEX "payment_reminder_invoice_id_level_key" ON "payment_reminder"("invoice_id", "level");

-- AddForeignKey
ALTER TABLE "payment_reminder" ADD CONSTRAINT "payment_reminder_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
