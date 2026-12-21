-- A resume for each finished book, written in the user's own words.
--
-- `summary` is the prose; `takeaways` is a JSON array of the lessons worth
-- re-reading. Both live on the existing `books` row rather than in a notes
-- table because there is exactly one resume per book, and a join for one text
-- column and one array would only add a way for the two to get out of step.
--
-- Books stay out of the data export on the user's explicit instruction: they
-- are for re-reading in the app, not for handing to an assistant.
--
-- The columns are nullable and guarded, so a database that predates this
-- migration keeps every existing row valid and re-running the file is a no-op.

ALTER TABLE public.books
  ADD COLUMN IF NOT EXISTS author text,
  ADD COLUMN IF NOT EXISTS summary text,
  ADD COLUMN IF NOT EXISTS takeaways jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS rating smallint;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'books_rating_check'
    ) THEN
        ALTER TABLE public.books
            ADD CONSTRAINT books_rating_check
            CHECK (rating IS NULL OR rating BETWEEN 1 AND 5);
    END IF;
END $$;

COMMENT ON COLUMN public.books.summary IS
    'The user''s own-words resume of the book; not exported';
COMMENT ON COLUMN public.books.takeaways IS
    'JSON array of key lessons from the book; not exported';
COMMENT ON COLUMN public.books.rating IS
    'Optional 1-5 rating';
