-- Widen price columns to match fractional share quantities and high-unit-price
-- instruments (e.g. fractional BTC, index points). This migration was committed
-- empty; applying it now brings scratch databases in line with the intent.

ALTER TABLE public.investment_holdings
  ALTER COLUMN avg_cost type numeric(24,8) using avg_cost::numeric(24,8),
  ALTER COLUMN manual_price type numeric(24,8) using manual_price::numeric(24,8);

ALTER TABLE public.investment_prices
  ALTER COLUMN close type numeric(24,8) using close::numeric(24,8);
