-- Allow water/hydration entries in the nutrition log.
alter table public.food_entries
  drop constraint if exists food_entries_meal_check;

alter table public.food_entries
  add constraint food_entries_meal_check
  check (meal = any (array['breakfast'::text, 'lunch'::text, 'dinner'::text, 'snack'::text, 'water'::text]));
