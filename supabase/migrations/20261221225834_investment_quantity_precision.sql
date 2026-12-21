-- Support fractional holdings with higher precision (e.g. crypto/fractional shares).
alter table public.investment_holdings
  alter column quantity type numeric(24,8) using quantity::numeric(24,8);