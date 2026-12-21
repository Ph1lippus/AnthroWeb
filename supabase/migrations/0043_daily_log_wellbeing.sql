-- Six subjective wellbeing factors, each rated 1-10 beside the mood readings.
--
-- They live on `daily_logs` rather than in a table of their own because they are
-- per-day scalars that are written by the journal and read back in the same
-- breath as mood. Adding a join for six small integers would make every chart
-- pay for the split. Nullable on purpose: a day with no reading is a real day,
-- and coercing an absent value to the midpoint would drag every average toward
-- the middle of the scale.
--
-- `smallint` rather than `integer`: six of these on one row, for years, and the
-- value can never leave 1-10. The same range is enforced by the database so a
-- client bug cannot write 0 or 11 and quietly skew a chart.

ALTER TABLE public.daily_logs
    ADD COLUMN IF NOT EXISTS anxiety smallint
        CHECK (anxiety IS NULL OR anxiety BETWEEN 1 AND 10),
    ADD COLUMN IF NOT EXISTS stress smallint
        CHECK (stress IS NULL OR stress BETWEEN 1 AND 10),
    ADD COLUMN IF NOT EXISTS energy smallint
        CHECK (energy IS NULL OR energy BETWEEN 1 AND 10),
    ADD COLUMN IF NOT EXISTS focus smallint
        CHECK (focus IS NULL OR focus BETWEEN 1 AND 10),
    ADD COLUMN IF NOT EXISTS irritability smallint
        CHECK (irritability IS NULL OR irritability BETWEEN 1 AND 10),
    ADD COLUMN IF NOT EXISTS loneliness smallint
        CHECK (loneliness IS NULL OR loneliness BETWEEN 1 AND 10);

COMMENT ON COLUMN public.daily_logs.anxiety IS
    'Subjective 1-10 anxiety rating for the day, written from the journal';
COMMENT ON COLUMN public.daily_logs.stress IS
    'Subjective 1-10 stress rating for the day, written from the journal';
COMMENT ON COLUMN public.daily_logs.energy IS
    'Subjective 1-10 energy level for the day, written from the journal';
COMMENT ON COLUMN public.daily_logs.focus IS
    'Subjective 1-10 focus/attention rating for the day, written from the journal';
COMMENT ON COLUMN public.daily_logs.irritability IS
    'Subjective 1-10 irritability rating for the day, written from the journal';
COMMENT ON COLUMN public.daily_logs.loneliness IS
    'Subjective 1-10 loneliness rating for the day, written from the journal';
