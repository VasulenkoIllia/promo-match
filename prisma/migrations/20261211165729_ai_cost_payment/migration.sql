-- The client's payments for the AI costs (docs/integrations.md, «Витрати AI»; owner's decision 2026-12-11). Additive:
-- a new, empty table; no other table is touched or locked.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "ai_cost_payment" (
    "id" SERIAL NOT NULL,
    "paid_on" DATE NOT NULL,
    "usd" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "ai_cost_payment_pkey" PRIMARY KEY ("id"),
    -- Not modelled by Prisma: a payment of nothing or below it is a slip; a correction removes the payment
    CONSTRAINT "ai_cost_payment_usd_check" CHECK ("usd" > 0)
);
