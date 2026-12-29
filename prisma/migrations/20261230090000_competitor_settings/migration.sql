-- How a competitor is read and paid for, out of the server's env (docs/integrations.md, «Конкуренти», owner's decision
-- 2026-12-29). Additive: one new, empty table; no existing column, index or row changes. The values of the env are
-- carried over on the server by WORKER=competitor-settings: the repository is public and names no site. Locks: the
-- foreign keys take SHARE ROW EXCLUSIVE on source and app_user (a few rows each) for a moment; an import that renews its
-- lease holds an UPDATE on its source row in an open transaction, so the wait is bounded by lock_timeout and the
-- migration rolls back past it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "competitor_settings" (
    "source_id" INTEGER NOT NULL,
    "service_source" TEXT,
    "photo_hosts" TEXT,
    "is_import_on" BOOLEAN NOT NULL DEFAULT false,
    "is_nightly_embed_on" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" INTEGER,

    CONSTRAINT "competitor_settings_pkey" PRIMARY KEY ("source_id"),
    -- Not modelled by Prisma: SOURCE_NAME of src/competitors/scraper-api.ts, and no import without a source to read
    CONSTRAINT "competitor_settings_service_source_check" CHECK ("service_source" ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
    CONSTRAINT "competitor_settings_photo_hosts_check" CHECK (char_length("photo_hosts") BETWEEN 1 AND 2000),
    CONSTRAINT "competitor_settings_import_check" CHECK (NOT "is_import_on" OR "service_source" IS NOT NULL)
);

-- CreateIndex
CREATE UNIQUE INDEX "competitor_settings_service_source_key" ON "competitor_settings"("service_source");

-- CreateIndex
CREATE INDEX "competitor_settings_updated_by_id_idx" ON "competitor_settings"("updated_by_id");

-- AddForeignKey
ALTER TABLE "competitor_settings" ADD CONSTRAINT "competitor_settings_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "source"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_settings" ADD CONSTRAINT "competitor_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
