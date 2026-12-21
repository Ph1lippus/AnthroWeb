-- Wellbeing becomes three time-of-day readings.
--
-- 0043 added six day-level wellbeing columns beside `daily_logs`. The journal
-- now asks the same six questions at three points in the day, so the values move
-- into one object keyed by slot:
--
--   { "morning": { "anxiety": 4, ... }, "afternoon": { ... }, "evening": { ... } }
--
-- One jsonb column rather than eighteen more smallints. The factors are read and
-- written as a set, every chart wants the slots together, and the vault seals the
-- whole value either way. It also means the shape can grow without another
-- migration, while the client validates each factor against the same 1-10 range.
--
-- The old six columns stay in place. They are the only copy of anything rated
-- before this migration, and when the vault is armed those values live inside the
-- sealed payload rather than in clear columns -- a SQL backfill could not reach
-- them. The client reads them as an evening reading when no newer reading exists,
-- so old days keep appearing exactly once instead of being dropped.
--
-- NOT NULL with an empty-object default so "no reading" is a value the client can
-- rely on rather than a missing column it has to branch on.

ALTER TABLE public.daily_logs
    ADD COLUMN IF NOT EXISTS wellbeing_readings jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.daily_logs
    DROP CONSTRAINT IF EXISTS daily_logs_wellbeing_readings_object;
ALTER TABLE public.daily_logs
    ADD CONSTRAINT daily_logs_wellbeing_readings_object
    CHECK (jsonb_typeof(wellbeing_readings) = 'object');

COMMENT ON COLUMN public.daily_logs.wellbeing_readings IS
    'Wellbeing readings keyed by slot: morning, afternoon, evening. Each slot holds anxiety, stress, energy, focus, irritability and loneliness, all integers 1-10.';
