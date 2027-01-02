-- Store per-region pain intensities alongside the existing overall intensity.
-- The app keeps `intensity` as the overall/max value for backward compatibility,
-- and uses `body_map.regions` entries like {label, intensity} for per-region detail.
alter table if exists public.pain_entries
  add column if not exists region_intensities jsonb not null default '[]'::jsonb;

comment on column public.pain_entries.region_intensities is
  'Per-region pain intensities: [{label, intensity}] (0-10). body_map may also carry this; overall intensity remains in intensity.';
