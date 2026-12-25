-- Bring the checked-in schema baseline into line with columns the app already
-- reads/writes on the live database (and therefore exports in JSON backups).
--
-- ADD COLUMN IF NOT EXISTS makes this a no-op on deployments that already have
-- these columns, while giving scratch databases and backup schema verification
-- the same shape as production.

ALTER TABLE public.daily_logs
  ADD COLUMN IF NOT EXISTS cardio boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS mobility boolean DEFAULT false,
  ADD COLUMN IF NOT EXISTS steps integer,
  ADD COLUMN IF NOT EXISTS phone_usage integer;

ALTER TABLE public.workout_completion_log
  ADD COLUMN IF NOT EXISTS name text,
  ADD COLUMN IF NOT EXISTS body_weight numeric;

ALTER TABLE public.academic_assessments
  ADD COLUMN IF NOT EXISTS due_date date;
