-- Drinks other than water (milk, juice, coffee, ...) also count toward hydration.
--
-- `hydration_ml` stores a food or an entry's fluid contribution in millilitres.
-- NULL means "derive from the entry's volume unit" (ml, l, cup, glass, fl oz),
-- so milk logged as "250 ml" hydrates without asking for a second number. An
-- explicit 0 means "does not hydrate", and a positive number lets drinks logged
-- in grams or by serving state their exact fluid contribution. Entries keep a
-- snapshot just like their macros, so editing a template never rewrites history.

ALTER TABLE public.foods
  ADD COLUMN IF NOT EXISTS hydration_ml numeric(10,2)
    CHECK (hydration_ml IS NULL OR hydration_ml >= 0);

ALTER TABLE public.food_entries
  ADD COLUMN IF NOT EXISTS hydration_ml numeric(10,2)
    CHECK (hydration_ml IS NULL OR hydration_ml >= 0);

COMMENT ON COLUMN public.foods.hydration_ml IS
  'Fluid contribution per serving in ml; null = derive from serving_amount and serving_unit';
COMMENT ON COLUMN public.food_entries.hydration_ml IS
  'Fluid contribution for this entry in ml; null = derive from quantity and volume unit, 0 = excluded';
