-- Daily-log nutrition totals accept up to two decimals, matching foods and
-- food_entries. They used to be integer columns, so a fractional value typed
-- into a macro field could not be saved.

ALTER TABLE public.daily_logs
  ALTER COLUMN calories TYPE numeric(10,2),
  ALTER COLUMN protein TYPE numeric(10,2),
  ALTER COLUMN carbs TYPE numeric(10,2),
  ALTER COLUMN fat TYPE numeric(10,2),
  ALTER COLUMN water TYPE numeric(10,2);
