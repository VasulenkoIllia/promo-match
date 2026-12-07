-- The hour of a source's import in Europe/Kyiv (docs/integrations.md, «Постачальники»; decisions 2026-12-07): the job
-- runs every hour at :17 and reads a supplier from its hour on (src/suppliers/settings.ts, nightlyPlan). Additive: a
-- column with a constant default, which Postgres stores without rewriting the table; the rows of before get 1, the
-- night run at 01:17 they had. The CHECK reads the few rows once. Locks: ACCESS EXCLUSIVE on source_settings for a
-- moment; the import reads the table at its start only, and lock_timeout as in the neighbouring migrations rolls the
-- migration back past a wait.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "source_settings" ADD COLUMN "import_hour" SMALLINT NOT NULL DEFAULT 1,
    -- Not modelled by Prisma: an hour of the day
    ADD CONSTRAINT "source_settings_import_hour_check" CHECK ("import_hour" BETWEEN 0 AND 23);
