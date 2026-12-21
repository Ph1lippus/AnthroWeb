-- Preferences for the ambient bar and the dashboard layout.
--
-- These are preferences, not data: they belong on the one settings row per user
-- rather than in a table of their own. Every column has a default that matches
-- how the app behaves without the migration, so an existing row keeps working
-- and the client can read the value without a null check.
--
-- The weather coordinates are saved rather than requested from the browser on
-- every load. Open-Meteo needs a latitude and longitude; asking the browser each
-- time would show a permission prompt forever and would fail silently offline.
-- A saved city also lets the user see weather for somewhere they are not.

ALTER TABLE public.user_settings
  ADD COLUMN IF NOT EXISTS dashboard_layout jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS weather_lat numeric(9,6)
    CHECK (weather_lat IS NULL OR weather_lat BETWEEN -90 AND 90),
  ADD COLUMN IF NOT EXISTS weather_lon numeric(9,6)
    CHECK (weather_lon IS NULL OR weather_lon BETWEEN -180 AND 180),
  ADD COLUMN IF NOT EXISTS weather_place text,
  ADD COLUMN IF NOT EXISTS weather_units text NOT NULL DEFAULT 'metric'
    CHECK (weather_units = ANY (ARRAY['metric'::text, 'imperial'::text])),
  ADD COLUMN IF NOT EXISTS clock_24h boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS ambient_bar_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS display_currency text NOT NULL DEFAULT 'EUR'
    CHECK (display_currency ~ '^[A-Z]{3}$');

COMMENT ON COLUMN public.user_settings.dashboard_layout IS
  'Dashboard section order and visibility; empty object means the curated default';
COMMENT ON COLUMN public.user_settings.weather_lat IS
  'Saved latitude for the ambient bar; null means weather is hidden';
COMMENT ON COLUMN public.user_settings.display_currency IS
  'Currency used for finance reports and net worth';
