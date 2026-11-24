-- Several photos of one product in a search (stage 5, feedback item 14; docs/integrations.md, «Журнал пошуків»): the
-- photos after the first and the size of each. Additive: two columns with a constant default, so no row is rewritten,
-- and a CHECK that reads the rows of a journal of a few days (the photos lie out of line and are not read).
-- Locks: ACCESS EXCLUSIVE on search_journal while the CHECK scans it; a search's journal write waits at most
-- lock_timeout and is lost with a line in the log, never the search.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "search_journal" ADD COLUMN     "more_photo_sizes" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "more_photos" BYTEA[] DEFAULT ARRAY[]::BYTEA[];

-- Not modelled by Prisma: sizes only beside the first photo, at most 3 more photos, each size positive, no NULL in
-- either array, no more kept photos than sizes. Each part is true or false, never NULL, which a CHECK would let pass
-- (0 < ALL of an empty array is true).
ALTER TABLE "search_journal" ADD CONSTRAINT "search_journal_more_photos_check" CHECK (
    "more_photo_sizes" IS NOT NULL AND "more_photos" IS NOT NULL
    AND array_position("more_photo_sizes", NULL) IS NULL AND array_position("more_photos", NULL) IS NULL
    AND (cardinality("more_photo_sizes") = 0 OR "has_photo")
    AND cardinality("more_photo_sizes") <= 3
    AND 0 < ALL ("more_photo_sizes")
    AND cardinality("more_photos") <= cardinality("more_photo_sizes")
);

-- A JPEG does not compress, as the first photo's column
ALTER TABLE "search_journal" ALTER COLUMN "more_photos" SET STORAGE EXTERNAL;
