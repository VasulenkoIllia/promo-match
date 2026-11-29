-- The settings of a source on its card (docs/integrations.md, «Постачальники», decisions 2026-11-29). Additive: a new
-- table with its index and foreign keys to source and app_user, then one row per supplier there is. Locks: the foreign
-- keys take SHARE ROW EXCLUSIVE on source and app_user (a few rows each) for a moment; an import that renews its lease
-- holds an UPDATE on its source row in an open transaction, so the wait is bounded by lock_timeout and the migration
-- rolls back past it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "source_settings" (
    "source_id" INTEGER NOT NULL,
    "is_paused" BOOLEAN NOT NULL DEFAULT true,
    "weekdays" SMALLINT[],
    "discount_percent" SMALLINT,
    "notes" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" INTEGER,

    CONSTRAINT "source_settings_pkey" PRIMARY KEY ("source_id"),
    -- Not modelled by Prisma (a list column is nullable to it): ISO days 1 to 7, at least one; the app writes them
    -- sorted without repeats (src/suppliers/settings.ts)
    CONSTRAINT "source_settings_weekdays_check" CHECK ("weekdays" IS NOT NULL AND array_ndims("weekdays") = 1
        AND cardinality("weekdays") BETWEEN 1 AND 7 AND "weekdays" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[]),
    CONSTRAINT "source_settings_discount_check" CHECK ("discount_percent" IS NULL OR "discount_percent" BETWEEN 0 AND 99),
    CONSTRAINT "source_settings_notes_check" CHECK ("notes" IS NULL OR char_length("notes") <= 2000)
);

-- CreateIndex
CREATE INDEX "source_settings_updated_by_id_idx" ON "source_settings"("updated_by_id");

-- AddForeignKey
ALTER TABLE "source_settings" ADD CONSTRAINT "source_settings_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_settings" ADD CONSTRAINT "source_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The nightly import as the code had it: every day, Makito paused (2026-11-23), Macma and Easy Gifts read by hand only
-- (2026-11-05); the discounts the adapters had as constants (AXPOL_DISCOUNT_PERCENT, BLUECOLLECTION_DISCOUNT_PERCENT)
INSERT INTO "source_settings" ("source_id", "is_paused", "weekdays", "discount_percent")
SELECT "id", "code" IN ('makito', 'macma', 'easygifts'), ARRAY[1, 2, 3, 4, 5, 6, 7]::SMALLINT[],
    CASE "code" WHEN 'axpol' THEN 25 WHEN 'bluecollection' THEN 45 END
FROM "source" WHERE "kind" = 'supplier';
