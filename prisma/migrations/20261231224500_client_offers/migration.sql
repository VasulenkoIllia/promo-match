-- Stage 10, step 3 (docs/integrations.md, «Пропозиції»; owner's decisions 2026-12-31): what the offers say and show of the
-- products of an order, and the offers given. Additive: three new, empty tables; no existing column, index or row changes.
-- Locks: the foreign keys take SHARE ROW EXCLUSIVE on client_order, client_order_item and photo for a moment, without a
-- scan; an import writing photos holds row locks in an open transaction, so the wait is bounded by lock_timeout and the
-- migration rolls back past it.
-- Rollback: the image of before knows none of these tables and works beside them; a product it removes from an order takes
-- its rows here with it.
SET lock_timeout = '5s';

-- CreateTable
CREATE TABLE "offer_item_text" (
    "item_id" INTEGER NOT NULL,
    "title" TEXT,
    "description" TEXT,
    "features" TEXT,
    "print_note" TEXT,
    "link" TEXT,
    "are_photos_chosen" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "offer_item_text_pkey" PRIMARY KEY ("item_id"),
    -- Not modelled by Prisma, as every CHECK below: the bounds of src/offers/request.ts
    CONSTRAINT "offer_item_text_length_check" CHECK (char_length("title") <= 200 AND char_length("description") <= 4000
        AND char_length("features") <= 2000 AND char_length("print_note") <= 1000 AND char_length("link") <= 500)
);

-- CreateTable
CREATE TABLE "offer_item_photo" (
    "id" SERIAL NOT NULL,
    "item_id" INTEGER NOT NULL,
    "position" SMALLINT NOT NULL,
    "photo_id" INTEGER,
    "jpeg" BYTEA,

    CONSTRAINT "offer_item_photo_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "offer_item_photo_position_check" CHECK ("position" >= 0),
    -- Of the catalogue or the user's own
    CONSTRAINT "offer_item_photo_kind_check" CHECK (num_nonnulls("photo_id", "jpeg") = 1),
    CONSTRAINT "offer_item_photo_jpeg_check" CHECK (octet_length("jpeg") BETWEEN 1 AND 2097152)
);

-- CreateTable
CREATE TABLE "offer" (
    "id" SERIAL NOT NULL,
    "order_id" INTEGER NOT NULL,
    "number" TEXT NOT NULL,
    "issued_on" DATE NOT NULL,
    "valid_until" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offer_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "offer_number_check" CHECK ("number" <> ''),
    CONSTRAINT "offer_valid_until_check" CHECK ("valid_until" >= "issued_on"),
    CONSTRAINT "offer_pdf_check" CHECK (octet_length("pdf") BETWEEN 1 AND 33554432)
);

-- CreateIndex
CREATE INDEX "offer_item_photo_item_id_idx" ON "offer_item_photo"("item_id");

-- CreateIndex
CREATE INDEX "offer_item_photo_photo_id_idx" ON "offer_item_photo"("photo_id");

-- CreateIndex
CREATE UNIQUE INDEX "offer_number_key" ON "offer"("number");

-- CreateIndex
CREATE INDEX "offer_order_id_idx" ON "offer"("order_id");

-- The order before its products, as the app locks them: the other way round a change going on would end in a deadlock
-- AddForeignKey
ALTER TABLE "offer" ADD CONSTRAINT "offer_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "client_order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_item_text" ADD CONSTRAINT "offer_item_text_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "client_order_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_item_photo" ADD CONSTRAINT "offer_item_photo_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "client_order_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_item_photo" ADD CONSTRAINT "offer_item_photo_photo_id_fkey" FOREIGN KEY ("photo_id") REFERENCES "photo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
