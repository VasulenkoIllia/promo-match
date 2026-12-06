-- The regular price of a variant on promotion beside the promotion's (docs/decisions.md, 2026-12-07; Blue Collection).
-- Additive: a new value of the enum at its end. Postgres writes no row and takes a brief lock of the type only; the value
-- is not used here, as one added in the same transaction may not be. No rollback of the value itself (Postgres drops no
-- enum value): code of before reads prices by kind and leaves it aside. lock_timeout as in the neighbouring migrations.
SET lock_timeout = '5s';

-- AlterEnum
ALTER TYPE "price_kind" ADD VALUE 'regular';
