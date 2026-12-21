-- Pain episodes: where, how bad, what kind, and in the user's own words.
--
-- The body map is additive to this shape, not a prerequisite for it. A click on
-- a silhouette writes a region name into `regions`; the textarea writes
-- `description`. Both can exist for the same episode, and a user who does not
-- know the anatomical name can describe it and still keep the structured fields.
--
-- `types` is constrained to the clinical grouping a doctor would use, so the
-- vocabulary cannot drift into one-off spellings that no chart can group.
-- `regions` is intentionally free text: the map is the source of the names, and
-- a migration per new body part is exactly the friction this is avoiding.
--
-- `body_map` carries the clicked coordinates when the map is used. It is `jsonb`
-- rather than a table because nothing queries it -- it exists so the map can be
-- redrawn over a saved episode -- and it stays empty for text-only entries.

CREATE TABLE IF NOT EXISTS public.pain_entries (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  pain_date date NOT NULL DEFAULT CURRENT_DATE,
  pain_time time without time zone,
  intensity smallint NOT NULL CHECK (intensity BETWEEN 0 AND 10),
  depth text
    CHECK (depth IS NULL OR depth = ANY (ARRAY['superficial'::text, 'moderate'::text, 'deep'::text])),
  regions text[] NOT NULL DEFAULT '{}'::text[],
  types text[] NOT NULL DEFAULT '{}'::text[],
  duration_minutes integer CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  triggers text[] NOT NULL DEFAULT '{}'::text[],
  description text,
  body_map jsonb,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT pain_entries_pkey PRIMARY KEY (id),
  CONSTRAINT pain_entries_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT pain_entries_types_check CHECK (
    types <@ ARRAY['muscular'::text, 'joint'::text, 'nerve'::text, 'headache'::text, 'visceral'::text, 'inflammatory'::text, 'bone'::text, 'skin'::text, 'other'::text]
  )
);

ALTER TABLE public.pain_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own pain entries" ON public.pain_entries;
CREATE POLICY "Users can manage their own pain entries"
  ON public.pain_entries
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS pain_entries_user_date_idx
  ON public.pain_entries (user_id, pain_date DESC);

COMMENT ON TABLE public.pain_entries IS
  'Pain episodes with intensity, clinical types, free-text description and optional body-map coordinates';
COMMENT ON COLUMN public.pain_entries.types IS
  'Clinical grouping: muscular, joint, nerve, headache, visceral, inflammatory, bone, skin, other';
COMMENT ON COLUMN public.pain_entries.body_map IS
  'Optional clicked regions and coordinates for redrawing the map; nothing queries it';
