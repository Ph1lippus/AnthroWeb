-- One generic goals table, so weight, GPA, money and reading goals can all be
-- rendered by the same dashboard card and read by the same export block.
--
-- The alternative was a column per goal type across `user_settings`, which is
-- where the existing weight and GPA targets already live. That works for two
-- goals and stops working at five: every new goal needs a migration, and each
-- one gives the dashboard another bespoke shape to know about.
--
-- `domain` names the feature that owns the maths. The row deliberately does not
-- store a cached `current_value`: that would be a second source of truth that
-- goes stale the moment a measurement or grade is edited. `metadata` carries the
-- domain-specific pointers an evaluator needs (a GPA scale id, an account id),
-- so the shape of this table never has to grow for a new goal type.
--
-- The weight goal keeps its number in `user_settings.target_weight`, which every
-- existing screen already reads. This row owns the deadline and the baseline;
-- one service function is the only writer that mirrors the target value into
-- both places, so the two cannot silently disagree.

CREATE TABLE IF NOT EXISTS public.goals (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  domain text NOT NULL
    CHECK (domain = ANY (ARRAY['weight'::text, 'gpa'::text, 'money'::text, 'reading'::text, 'study'::text, 'custom'::text])),
  title text NOT NULL,
  metric text,
  start_value numeric(14,3),
  target_value numeric(14,3),
  start_date date,
  target_date date,
  status text NOT NULL DEFAULT 'active'
    CHECK (status = ANY (ARRAY['active'::text, 'achieved'::text, 'paused'::text, 'abandoned'::text])),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT goals_pkey PRIMARY KEY (id),
  CONSTRAINT goals_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT goals_target_date_check CHECK (target_date IS NULL OR start_date IS NULL OR target_date >= start_date)
);

ALTER TABLE public.goals ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own goals" ON public.goals;
CREATE POLICY "Users can manage their own goals"
  ON public.goals
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- The dashboard asks for "my active goals" and the export asks for the same, so
-- the index is led by the column the query filters on first.
CREATE INDEX IF NOT EXISTS goals_user_status_domain_idx
  ON public.goals (user_id, status, domain);

COMMENT ON TABLE public.goals IS
  'One row per goal; domain decides which feature evaluates progress';
COMMENT ON COLUMN public.goals.metadata IS
  'Domain-specific pointers such as a GPA scale id or a finance account id';
