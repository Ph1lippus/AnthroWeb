-- A food log built from the user's own foods. There is no built-in database and
-- no barcode provider: a food is a row the user writes once and reuses.
--
-- `foods` holds the per-serving nutrition. `food_entries` holds a snapshot of
-- the totals for what was actually eaten. That duplication is the point: editing
-- a saved food next month must not silently rewrite what last month's intake
-- was. The entry is the record, the food is the template.
--
-- `sodium` is milligrams while the macros are grams, matching how labels print
-- them; keeping every number in one unit would make the entry form wrong at the
-- point of data entry, which is the only place the error is cheap to avoid.
--
-- The daily log's four macro columns stay the day's totals. `nutrition_source`
-- records which of the two writers last set them, so the page can show "from the
-- food log" and disable the manual fields without either side overwriting the
-- other by accident.

CREATE TABLE IF NOT EXISTS public.foods (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  brand text,
  serving_amount numeric(10,2) NOT NULL DEFAULT 100 CHECK (serving_amount > 0),
  serving_unit text NOT NULL DEFAULT 'g',
  calories numeric(10,2) CHECK (calories IS NULL OR calories >= 0),
  protein numeric(10,2) CHECK (protein IS NULL OR protein >= 0),
  carbs numeric(10,2) CHECK (carbs IS NULL OR carbs >= 0),
  fat numeric(10,2) CHECK (fat IS NULL OR fat >= 0),
  fiber numeric(10,2) CHECK (fiber IS NULL OR fiber >= 0),
  sugar numeric(10,2) CHECK (sugar IS NULL OR sugar >= 0),
  sodium numeric(10,2) CHECK (sodium IS NULL OR sodium >= 0),
  is_favorite boolean NOT NULL DEFAULT false,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT foods_pkey PRIMARY KEY (id),
  CONSTRAINT foods_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT foods_name_check CHECK (length(btrim(name)) > 0)
);

ALTER TABLE public.foods ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own foods" ON public.foods;
CREATE POLICY "Users can manage their own foods"
  ON public.foods
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- Case-insensitive so "Chicken" and "chicken" cannot both be saved as separate
-- foods by a paste that changed the capitalisation.
CREATE UNIQUE INDEX IF NOT EXISTS foods_user_name_lower_idx
  ON public.foods (user_id, lower(name));

CREATE INDEX IF NOT EXISTS foods_user_favorite_name_idx
  ON public.foods (user_id, is_favorite, name);

CREATE TABLE IF NOT EXISTS public.food_entries (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  log_date date NOT NULL DEFAULT CURRENT_DATE,
  meal text NOT NULL DEFAULT 'snack'
    CHECK (meal = ANY (ARRAY['breakfast'::text, 'lunch'::text, 'dinner'::text, 'snack'::text])),
  -- Null when the row was pasted or typed freehand, or when the saved food it
  -- came from was deleted. The snapshot keeps the entry readable either way.
  food_id uuid,
  name text NOT NULL,
  quantity numeric(10,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit text,
  -- Totals for this entry, not per serving.
  calories numeric(10,2) CHECK (calories IS NULL OR calories >= 0),
  protein numeric(10,2) CHECK (protein IS NULL OR protein >= 0),
  carbs numeric(10,2) CHECK (carbs IS NULL OR carbs >= 0),
  fat numeric(10,2) CHECK (fat IS NULL OR fat >= 0),
  fiber numeric(10,2) CHECK (fiber IS NULL OR fiber >= 0),
  sugar numeric(10,2) CHECK (sugar IS NULL OR sugar >= 0),
  sodium numeric(10,2) CHECK (sodium IS NULL OR sodium >= 0),
  source text NOT NULL DEFAULT 'manual'
    CHECK (source = ANY (ARRAY['manual'::text, 'saved'::text, 'paste'::text])),
  raw_text text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT food_entries_pkey PRIMARY KEY (id),
  CONSTRAINT food_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT food_entries_food_id_fkey FOREIGN KEY (food_id)
    REFERENCES public.foods(id) ON DELETE SET NULL,
  CONSTRAINT food_entries_name_check CHECK (length(btrim(name)) > 0)
);

ALTER TABLE public.food_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own food entries" ON public.food_entries;
CREATE POLICY "Users can manage their own food entries"
  ON public.food_entries
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- The nutrition page and the daily-log sync both ask for one day at a time.
CREATE INDEX IF NOT EXISTS food_entries_user_date_idx
  ON public.food_entries (user_id, log_date, meal, sort_order);
CREATE INDEX IF NOT EXISTS food_entries_user_food_idx
  ON public.food_entries (user_id, food_id);

-- Which writer last set the daily macros. 'food_log' means the totals were
-- computed from food_entries and the manual fields are read-only for that day;
-- 'manual' means the user typed them on the daily log. Kept explicit so neither
-- side has to guess and neither can overwrite the other without saying so.
ALTER TABLE public.daily_logs
  ADD COLUMN IF NOT EXISTS nutrition_source text NOT NULL DEFAULT 'manual'
    CHECK (nutrition_source = ANY (ARRAY['manual'::text, 'food_log'::text]));

COMMENT ON TABLE public.foods IS
  'User-authored food templates with per-serving nutrition';
COMMENT ON TABLE public.food_entries IS
  'What was eaten; macros are a snapshot of the entry, not a live join to foods';
COMMENT ON COLUMN public.daily_logs.nutrition_source IS
  'Which writer last set the daily macro totals: manual entry or the food log';
