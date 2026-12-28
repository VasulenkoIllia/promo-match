-- Pairs of a competitor's product and a supplier's model found by EAN (docs/integrations.md, «Конкуренти», owner's
-- decision 2026-12-28). Additive: one more value of the enum, no row or table changes. ADD VALUE takes no lock on
-- competitor_match, only on the type for a moment. The value stays if the app is rolled back: an older version neither
-- writes nor removes such pairs, and shows them as the others.
SET lock_timeout = '5s';

-- AlterEnum
ALTER TYPE "match_method" ADD VALUE 'ean';
