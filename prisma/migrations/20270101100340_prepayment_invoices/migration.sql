-- Stage 10, step 6 (docs/integrations.md, «Рахунки й оплати»; owner's decisions 2027-01-01): an invoice before the delivery
-- (a part of the sum or all of it) beside the one after it, which takes off what was asked for before. Additive but for one
-- NOT NULL dropped: an invoice before the delivery has no delivery note, it names the confirmation instead. No row changes:
-- every invoice of before is of the kind "delivery" by the default. All the kinds take their numbers from the one series.
-- Locks: ACCESS EXCLUSIVE on invoice and SHARE ROW EXCLUSIVE on order_confirmation for a moment. The CHECK and the index
-- read the whole of invoice: it is small and written by hand alone. The wait is bounded by lock_timeout, and past it the
-- migration rolls back.
-- Rollback: the image of before goes on beside it. What it writes is an invoice after the delivery, which the default and
-- the CHECK let through; an invoice before the delivery it leaves out of the order's page, but counts it, so it gives no
-- second invoice of the whole sum to an order that has one.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "invoice_kind" AS ENUM ('delivery', 'prepayment', 'final');

-- AlterTable
ALTER TABLE "invoice" ADD COLUMN "kind" "invoice_kind" NOT NULL DEFAULT 'delivery',
ADD COLUMN "confirmation_id" INTEGER,
ALTER COLUMN "delivery_note_id" DROP NOT NULL,
-- Not modelled by Prisma: each kind names what it is made of, and that alone
ADD CONSTRAINT "invoice_source_check" CHECK (CASE WHEN "kind" = 'prepayment'
    THEN "confirmation_id" IS NOT NULL AND "delivery_note_id" IS NULL
    ELSE "confirmation_id" IS NULL AND "delivery_note_id" IS NOT NULL END);

-- CreateIndex
CREATE INDEX "invoice_confirmation_id_idx" ON "invoice"("confirmation_id");

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_confirmation_id_fkey" FOREIGN KEY ("confirmation_id") REFERENCES "order_confirmation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
