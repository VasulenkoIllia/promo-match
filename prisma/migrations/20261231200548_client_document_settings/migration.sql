-- Stage 10, step 1 (docs/integrations.md, «Документи»; owner's decisions 2026-12-31): the clients, what the documents show
-- of a user, our details with the defaults of a document, and the series of numbers. Additive: new tables only, two of them
-- with their first rows; no existing column, index or row changes. Locks: the two foreign keys take SHARE ROW EXCLUSIVE on
-- app_user (a few rows) for a moment, so the wait is bounded by lock_timeout and the migration rolls back past it.
-- Rollback: the image of before knows none of these tables and works beside them.
SET lock_timeout = '5s';

-- CreateEnum
CREATE TYPE "client_kind" AS ENUM ('person', 'organisation');

-- CreateEnum
CREATE TYPE "salutation" AS ENUM ('mr', 'ms');

-- CreateEnum
CREATE TYPE "numbered_kind" AS ENUM ('client', 'offer', 'order_confirmation', 'delivery_note', 'invoice');

-- CreateTable
CREATE TABLE "user_profile" (
    "user_id" INTEGER NOT NULL,
    "name" TEXT,
    "photo" BYTEA,
    "photo_sha256" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_profile_pkey" PRIMARY KEY ("user_id"),
    -- Not modelled by Prisma, as every CHECK below: the bounds of src/profile/routes.ts and photo.ts
    CONSTRAINT "user_profile_name_check" CHECK (char_length("name") BETWEEN 1 AND 100),
    CONSTRAINT "user_profile_photo_check" CHECK (("photo" IS NULL) = ("photo_sha256" IS NULL) AND octet_length("photo") <= 1048576),
    CONSTRAINT "user_profile_photo_sha256_check" CHECK ("photo_sha256" ~ '^[0-9a-f]{64}$')
);

-- CreateTable
CREATE TABLE "client" (
    "id" SERIAL NOT NULL,
    "number" TEXT NOT NULL,
    "kind" "client_kind" NOT NULL,
    "company_name" TEXT,
    "salutation" "salutation",
    "first_name" TEXT,
    "last_name" TEXT,
    "street" TEXT,
    "postal_code" TEXT,
    "city" TEXT,
    "country" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "is_archived" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_pkey" PRIMARY KEY ("id"),
    -- Who the documents are made out to: an organisation by its name, a person by their last name
    CONSTRAINT "client_name_check" CHECK (CASE "kind" WHEN 'organisation' THEN "company_name" IS NOT NULL ELSE "last_name" IS NOT NULL END)
);

-- CreateTable
CREATE TABLE "numbering" (
    "kind" "numbered_kind" NOT NULL,
    "prefix" TEXT NOT NULL DEFAULT '',
    "next_number" INTEGER NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "numbering_pkey" PRIMARY KEY ("kind"),
    CONSTRAINT "numbering_prefix_check" CHECK (char_length("prefix") <= 20),
    CONSTRAINT "numbering_next_number_check" CHECK ("next_number" BETWEEN 1 AND 999999999)
);

-- CreateTable
CREATE TABLE "document_settings" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "name" TEXT,
    "owner" TEXT,
    "street" TEXT,
    "postal_code" TEXT,
    "city" TEXT,
    "country" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "website" TEXT,
    "vat_id" TEXT,
    "tax_number" TEXT,
    "bank_name" TEXT,
    "iban" TEXT,
    "bic" TEXT,
    "vat_percent" DECIMAL(5,2) NOT NULL DEFAULT 19,
    "markup_percent" DECIMAL(6,2),
    "prepayment_percent" SMALLINT NOT NULL DEFAULT 60,
    "offer_valid_days" SMALLINT NOT NULL DEFAULT 14,
    "payment_days" SMALLINT NOT NULL DEFAULT 14,
    "production_time" TEXT,
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_by_id" INTEGER,

    CONSTRAINT "document_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "document_settings_id_check" CHECK ("id" = 1),
    CONSTRAINT "document_settings_vat_percent_check" CHECK ("vat_percent" BETWEEN 0 AND 100),
    CONSTRAINT "document_settings_markup_percent_check" CHECK ("markup_percent" BETWEEN 0 AND 1000),
    CONSTRAINT "document_settings_prepayment_percent_check" CHECK ("prepayment_percent" BETWEEN 1 AND 100),
    CONSTRAINT "document_settings_offer_valid_days_check" CHECK ("offer_valid_days" BETWEEN 1 AND 365),
    CONSTRAINT "document_settings_payment_days_check" CHECK ("payment_days" BETWEEN 0 AND 365)
);

-- CreateIndex
CREATE UNIQUE INDEX "client_number_key" ON "client"("number");

-- CreateIndex
CREATE INDEX "document_settings_updated_by_id_idx" ON "document_settings"("updated_by_id");

-- AddForeignKey
ALTER TABLE "user_profile" ADD CONSTRAINT "user_profile_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_settings" ADD CONSTRAINT "document_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "app_user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The rows the code reads and changes, never makes: a series per kind, and the one row of settings with its defaults.
-- The prefixes are those of the client's sample documents; the admin sets the numbers to go on from.
INSERT INTO "numbering" ("kind", "prefix", "next_number") VALUES
    ('client', '', 1000), ('offer', 'AN-', 1000), ('order_confirmation', 'AB-', 1000), ('delivery_note', 'LI-', 1000),
    ('invoice', 'RE-', 1000);
INSERT INTO "document_settings" ("id") VALUES (1);
