-- «Порівняння цін», stage 2 (docs/integrations.md; owner's decisions 2026-12-29): the printing the competitors' prices of
-- a comparison are shown with. Additive: a new type and a column of a small table with a constant default, so no row is
-- rewritten and an earlier image, which does not name the column, still adds rows. Locks: ACCESS EXCLUSIVE on
-- price_comparison for a moment; the wait for it is bounded by lock_timeout, past which the migration rolls back.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "comparison_printing" AS ENUM ('none', 'one_color', 'full_color', 'engraving');

-- AlterTable
ALTER TABLE "price_comparison" ADD COLUMN     "printing" "comparison_printing" NOT NULL DEFAULT 'none';
