-- The ledger of paid AI calls (docs/integrations.md, «Витрати AI»; owner's decision 2026-12-01). Additive: two new
-- types, a new table, its indexes and a foreign key to sync_run. Locks: the foreign key takes SHARE ROW EXCLUSIVE on
-- sync_run (a few thousand rows) for a moment; the new table is empty.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "ai_provider" AS ENUM ('claude', 'gemini', 'voyage');

-- CreateEnum
CREATE TYPE "ai_action" AS ENUM ('search_reading', 'search_vectors', 'search_feature_check', 'catalog_vectors', 'competitor_translation', 'competitor_vectors');

-- CreateTable
CREATE TABLE "ai_cost" (
    "id" SERIAL NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "action" "ai_action" NOT NULL,
    "provider" "ai_provider" NOT NULL,
    "model" TEXT NOT NULL,
    "input_tokens" INTEGER NOT NULL DEFAULT 0,
    "output_tokens" INTEGER NOT NULL DEFAULT 0,
    "photos" INTEGER NOT NULL DEFAULT 0,
    "text_chars" INTEGER NOT NULL DEFAULT 0,
    "list_usd" DECIMAL(18,10) NOT NULL,
    "markup" DECIMAL(8,4) NOT NULL,
    "search_id" UUID,
    "sync_run_id" INTEGER,

    CONSTRAINT "ai_cost_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma: the units and the amount are not negative; a markup below 1 would sell under the list
    -- price (AI_COST_MARKUP, src/costs/markup.ts)
    CONSTRAINT "ai_cost_amounts_check" CHECK (
        "input_tokens" >= 0 AND "output_tokens" >= 0 AND "photos" >= 0 AND "text_chars" >= 0
        AND "list_usd" >= 0 AND "markup" >= 1
    ),
    -- A search's action has its search and no run; a run's action has its run and no search. Each side is true or false,
    -- never NULL, which a CHECK would let pass.
    CONSTRAINT "ai_cost_link_check" CHECK (
        ("action" IN ('search_reading', 'search_vectors', 'search_feature_check')) = ("search_id" IS NOT NULL)
        AND ("search_id" IS NULL) = ("sync_run_id" IS NOT NULL)
    )
);

-- CreateIndex
CREATE INDEX "ai_cost_created_at_idx" ON "ai_cost"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_cost_search_id_action_key" ON "ai_cost"("search_id", "action");

-- CreateIndex
CREATE UNIQUE INDEX "ai_cost_sync_run_id_action_key" ON "ai_cost"("sync_run_id", "action");

-- AddForeignKey
ALTER TABLE "ai_cost" ADD CONSTRAINT "ai_cost_sync_run_id_fkey" FOREIGN KEY ("sync_run_id") REFERENCES "sync_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
