-- «Порівняння цін», stage 4 (docs/integrations.md, «Ручні пари»; owner's decisions 2026-12-29 and 2026-12-30): a person's
-- word on a pair of a competitor's product and a supplier's model, kept apart from competitor_match, which every import
-- rewrites. Additive: one more value of the enum and a new, empty table; no existing row or column changes. The value is
-- not used here, as Postgres refuses a new one in the transaction that adds it. Locks: ADD VALUE takes one on the type
-- for a moment; the foreign keys take SHARE ROW EXCLUSIVE on product_model for a moment, without a scan. An import writing
-- models holds row locks in an open transaction, so the wait is bounded by lock_timeout and the migration rolls back past it.
-- An earlier image shows the pairs put by hand as the others and does not know the decisions: its import may bring back a
-- pair taken off or drop one put by hand, and the next import of this image puts both right from the decisions.
SET lock_timeout = '5s';

-- AlterEnum
ALTER TYPE "match_method" ADD VALUE 'manual';

-- CreateTable
CREATE TABLE "competitor_match_decision" (
    "competitor_model_id" INTEGER NOT NULL,
    "model_id" INTEGER NOT NULL,
    "is_same" BOOLEAN NOT NULL,
    "decided_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "competitor_match_decision_pkey" PRIMARY KEY ("competitor_model_id","model_id")
);

-- CreateIndex
CREATE INDEX "competitor_match_decision_model_id_idx" ON "competitor_match_decision"("model_id");

-- AddForeignKey
ALTER TABLE "competitor_match_decision" ADD CONSTRAINT "competitor_match_decision_competitor_model_id_fkey" FOREIGN KEY ("competitor_model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_match_decision" ADD CONSTRAINT "competitor_match_decision_model_id_fkey" FOREIGN KEY ("model_id") REFERENCES "product_model"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
