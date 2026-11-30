-- Stage 8b (docs/integrations.md, «Конкуренти», decisions 2026-11-30): the competitors' translated texts and their
-- shared categories. Additive: a new enum and two empty tables, with an index and two foreign keys (to product_model and
-- category). Each foreign key takes SHARE ROW EXCLUSIVE on its table for a moment; an import writing models holds row
-- locks in an open transaction, so the wait is bounded by lock_timeout and the migration rolls back past it.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "category_method" AS ENUM ('code', 'nearest');

-- CreateTable
CREATE TABLE "model_category" (
    "model_id" INTEGER NOT NULL,
    "category_id" INTEGER NOT NULL,
    "method" "category_method" NOT NULL,
    "share" REAL NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "model_category_pkey" PRIMARY KEY ("model_id"),
    CONSTRAINT "model_category_share_check" CHECK ("share" > 0 AND "share" <= 1)
);

-- CreateTable
CREATE TABLE "text_translation" (
    "source_sha256" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "translate_model" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "text_translation_pkey" PRIMARY KEY ("source_sha256","language")
);

-- CreateIndex
CREATE INDEX "model_category_category_id_idx" ON "model_category"("category_id");

-- AddForeignKey
ALTER TABLE "model_category" ADD CONSTRAINT "model_category_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "model_category" ADD CONSTRAINT "model_category_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
