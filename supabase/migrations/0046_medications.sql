-- Medications and supplements, with a real schedule and a taken/skipped log.
--
-- Three tables rather than one row with a JSON schedule. A schedule as JSON is
-- easy to write and awkward to query: "what is due this morning" becomes a
-- client-side scan, and a time the user changes has no identity to attach a
-- log to. A schedule row can be pointed at, so marking a dose taken is a row
-- that cannot be confused with tomorrow's.
--
-- "Missed" is deliberately not a stored status. A dose that was scheduled and
-- has no log is missed by definition; storing it would mean writing rows for a
-- future that has not happened and rewriting them as time passes. The UI derives
-- it, the database only records what was actually done.
--
-- Supplements are the same table with `kind = 'supplement'`. They are taken on a
-- schedule and logged exactly like medication, so a second table would duplicate
-- every column and every query for no gain.

CREATE TABLE IF NOT EXISTS public.medications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  kind text NOT NULL DEFAULT 'medication'
    CHECK (kind = ANY (ARRAY['medication'::text, 'supplement'::text])),
  name text NOT NULL,
  dose_amount numeric(10,3) CHECK (dose_amount IS NULL OR dose_amount > 0),
  dose_unit text,
  form text,
  start_on date,
  end_on date,
  is_active boolean NOT NULL DEFAULT true,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT medications_pkey PRIMARY KEY (id),
  CONSTRAINT medications_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT medications_name_check CHECK (length(btrim(name)) > 0),
  CONSTRAINT medications_window_check CHECK (end_on IS NULL OR start_on IS NULL OR end_on >= start_on)
);

ALTER TABLE public.medications ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own medications" ON public.medications;
CREATE POLICY "Users can manage their own medications"
  ON public.medications
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS medications_user_active_kind_idx
  ON public.medications (user_id, is_active, kind);

CREATE TABLE IF NOT EXISTS public.medication_schedules (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  medication_id uuid NOT NULL,
  time_of_day time without time zone NOT NULL,
  days_of_week integer[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5, 6, 7],
  starts_on date,
  ends_on date,
  created_at timestamp with time zone DEFAULT now(),
  CONSTRAINT medication_schedules_pkey PRIMARY KEY (id),
  CONSTRAINT medication_schedules_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT medication_schedules_medication_id_fkey FOREIGN KEY (medication_id)
    REFERENCES public.medications(id) ON DELETE CASCADE,
  CONSTRAINT medication_schedules_days_check CHECK (
    days_of_week <@ ARRAY[1, 2, 3, 4, 5, 6, 7]
    AND cardinality(days_of_week) > 0
  ),
  CONSTRAINT medication_schedules_window_check CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on)
);

ALTER TABLE public.medication_schedules ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own medication schedules" ON public.medication_schedules;
CREATE POLICY "Users can manage their own medication schedules"
  ON public.medication_schedules
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS medication_schedules_user_med_idx
  ON public.medication_schedules (user_id, medication_id, time_of_day);

CREATE TABLE IF NOT EXISTS public.medication_logs (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  medication_id uuid NOT NULL,
  -- Null for an ad-hoc dose: something taken now that was never scheduled.
  schedule_id uuid,
  -- Null for an ad-hoc dose for the same reason; a scheduled dose carries the
  -- instant it was due (midnight on the day plus the schedule's time).
  scheduled_for timestamp with time zone,
  taken_at timestamp with time zone,
  status text NOT NULL DEFAULT 'taken'
    CHECK (status = ANY (ARRAY['taken'::text, 'skipped'::text])),
  dose_amount numeric(10,3) CHECK (dose_amount IS NULL OR dose_amount > 0),
  dose_unit text,
  note text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT medication_logs_pkey PRIMARY KEY (id),
  CONSTRAINT medication_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT medication_logs_medication_id_fkey FOREIGN KEY (medication_id)
    REFERENCES public.medications(id) ON DELETE CASCADE,
  CONSTRAINT medication_logs_schedule_id_fkey FOREIGN KEY (schedule_id)
    REFERENCES public.medication_schedules(id) ON DELETE SET NULL
);

ALTER TABLE public.medication_logs ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own medication logs" ON public.medication_logs;
CREATE POLICY "Users can manage their own medication logs"
  ON public.medication_logs
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS medication_logs_user_scheduled_idx
  ON public.medication_logs (user_id, scheduled_for DESC);
CREATE INDEX IF NOT EXISTS medication_logs_user_med_taken_idx
  ON public.medication_logs (user_id, medication_id, taken_at DESC);

-- One log per schedule per due instant. Marking the same dose taken twice (a
-- double click, a retry, two tabs) updates the existing row rather than
-- inserting a second "taken" record for one dose.
--
-- Deliberately not a partial index: PostgREST's upsert names the conflict
-- columns, and Postgres will only infer a partial unique index when the
-- statement repeats its predicate, which PostgREST cannot express. Standard SQL
-- unique indexes treat NULLs as distinct, so ad-hoc doses (null schedule and
-- null due instant) still stack freely.
CREATE UNIQUE INDEX IF NOT EXISTS medication_logs_schedule_due_idx
  ON public.medication_logs (user_id, schedule_id, scheduled_for);

COMMENT ON TABLE public.medications IS
  'Medications and supplements; kind separates the two';
COMMENT ON TABLE public.medication_schedules IS
  'Recurring dose times; ad-hoc doses have no schedule row';
COMMENT ON TABLE public.medication_logs IS
  'What was taken or skipped; missed is derived from the schedule, never stored';
