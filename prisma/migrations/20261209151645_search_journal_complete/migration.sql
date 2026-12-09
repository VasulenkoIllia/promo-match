-- Whether a search's answer was complete, in the journal (docs/integrations.md, «Журнал пошуків»; owner's decision
-- 2026-12-09, docs/decisions.md): since 2026-12-08 a search answers without a list that ran past its timeout, and a
-- manager's grade stood on such an answer with no mark of it. Additive: two nullable columns without a default, so no
-- row is rewritten and the searches of before stay NULL (not known), and a CHECK that reads the journal's rows once (90
-- days of searches at most, a few thousand; the photos lie out of line and are not read).
-- Locks: ACCESS EXCLUSIVE on search_journal while the CHECK scans it, for which a search's journal write and a grade's
-- read of its search wait; behind a pruning batch or another reader the migration waits at most lock_timeout. Past it
-- the migration fails as a whole and stays marked failed: `prisma migrate resolve --rolled-back
-- 20261209151645_search_journal_complete`, then deploy again (docs/deployment.md, «Коли міграція впала»). Reset at the
-- end, as 20261209000000_text_index_build_params.
-- Back: the release before neither reads nor writes the columns, and its rows are NULL in both, which the CHECK takes.
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "search_journal" ADD COLUMN     "is_complete" BOOLEAN,
ADD COLUMN     "left_out_lists" TEXT[];

-- Not modelled by Prisma: both set or neither (neither: a search of before this mark), no NULL among the names. Each
-- part is true or false, never NULL, which a CHECK would let pass. That a list left out makes the answer incomplete is
-- the code's to hold (src/search/search.ts), not checked here: a refused row would lose the search's text and photo for
-- the sake of the mark.
ALTER TABLE "search_journal" ADD CONSTRAINT "search_journal_complete_check" CHECK (
    ("is_complete" IS NULL AND "left_out_lists" IS NULL)
    OR ("is_complete" IS NOT NULL AND "left_out_lists" IS NOT NULL AND array_position("left_out_lists", NULL) IS NULL)
);

RESET lock_timeout;
