-- Manual finance tracking, plus manually-entered investment holdings.
--
-- There is no bank sync here and there is not meant to be: an account is a row
-- the user creates, a transaction is a row the user types, and a holding is a
-- quantity the user enters from their broker. That keeps the app free of
-- credentials, third-party rate limits and a reconciliation problem it cannot
-- win. Prices are the one thing fetched automatically (see the Edge Function),
-- and even those fall back to a manual value.
--
-- Everything is one migration because the tables genuinely reference each other
-- -- a transaction needs an account, a budget needs a category, a holding can
-- point at an investment account -- and a deploy should not be able to land
-- half of that graph.
--
-- Money is `numeric`, never a float. `numeric(14,2)` holds up to just under a
-- trillion units with exact cents, which is more than this app will ever see and
-- costs a few bytes a row.
--
-- Amounts are always positive; `kind` carries the sign. A transfer is one row
-- with two account references rather than a pair of rows, so it cannot be half
-- deleted and it cannot be double-counted in a net-worth sum.

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.finance_accounts (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'checking'
    CHECK (kind = ANY (ARRAY['checking'::text, 'savings'::text, 'cash'::text, 'credit'::text, 'investment'::text, 'loan'::text, 'other'::text])),
  currency text NOT NULL DEFAULT 'EUR'
    CHECK (currency ~ '^[A-Z]{3}$'),
  opening_balance numeric(14,2) NOT NULL DEFAULT 0,
  institution text,
  is_archived boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  notes text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT finance_accounts_pkey PRIMARY KEY (id),
  CONSTRAINT finance_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT finance_accounts_name_check CHECK (length(btrim(name)) > 0)
);

ALTER TABLE public.finance_accounts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own finance accounts" ON public.finance_accounts;
CREATE POLICY "Users can manage their own finance accounts"
  ON public.finance_accounts
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS finance_accounts_user_sort_idx
  ON public.finance_accounts (user_id, is_archived, sort_order);

-- ---------------------------------------------------------------------------
-- Categories
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.finance_categories (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'expense'
    CHECK (kind = ANY (ARRAY['income'::text, 'expense'::text, 'transfer'::text])),
  parent_id uuid,
  color text,
  icon text,
  sort_order integer NOT NULL DEFAULT 0,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT finance_categories_pkey PRIMARY KEY (id),
  CONSTRAINT finance_categories_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT finance_categories_parent_id_fkey FOREIGN KEY (parent_id)
    REFERENCES public.finance_categories(id) ON DELETE SET NULL,
  CONSTRAINT finance_categories_name_check CHECK (length(btrim(name)) > 0),
  CONSTRAINT finance_categories_user_kind_name_key UNIQUE (user_id, kind, name)
);

ALTER TABLE public.finance_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own finance categories" ON public.finance_categories;
CREATE POLICY "Users can manage their own finance categories"
  ON public.finance_categories
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS finance_categories_user_kind_idx
  ON public.finance_categories (user_id, kind, sort_order);

-- ---------------------------------------------------------------------------
-- Recurring rules
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.finance_recurring (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  category_id uuid,
  name text NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  kind text NOT NULL DEFAULT 'expense'
    CHECK (kind = ANY (ARRAY['income'::text, 'expense'::text])),
  frequency text NOT NULL DEFAULT 'monthly'
    CHECK (frequency = ANY (ARRAY['daily'::text, 'weekly'::text, 'biweekly'::text, 'monthly'::text, 'quarterly'::text, 'yearly'::text])),
  interval_count integer NOT NULL DEFAULT 1 CHECK (interval_count >= 1),
  next_due_on date NOT NULL,
  end_on date,
  auto_post boolean NOT NULL DEFAULT false,
  last_posted_on date,
  is_active boolean NOT NULL DEFAULT true,
  note text,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT finance_recurring_pkey PRIMARY KEY (id),
  CONSTRAINT finance_recurring_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT finance_recurring_account_id_fkey FOREIGN KEY (account_id)
    REFERENCES public.finance_accounts(id) ON DELETE CASCADE,
  CONSTRAINT finance_recurring_category_id_fkey FOREIGN KEY (category_id)
    REFERENCES public.finance_categories(id) ON DELETE SET NULL,
  CONSTRAINT finance_recurring_window_check CHECK (end_on IS NULL OR end_on >= next_due_on)
);

ALTER TABLE public.finance_recurring ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own recurring transactions" ON public.finance_recurring;
CREATE POLICY "Users can manage their own recurring transactions"
  ON public.finance_recurring
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS finance_recurring_user_due_idx
  ON public.finance_recurring (user_id, is_active, next_due_on);

-- ---------------------------------------------------------------------------
-- Transactions
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.finance_transactions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  account_id uuid NOT NULL,
  category_id uuid,
  transfer_account_id uuid,
  recurring_id uuid,
  occurred_on date NOT NULL DEFAULT CURRENT_DATE,
  amount numeric(14,2) NOT NULL CHECK (amount > 0),
  kind text NOT NULL DEFAULT 'expense'
    CHECK (kind = ANY (ARRAY['income'::text, 'expense'::text, 'transfer'::text])),
  payee text,
  note text,
  is_cleared boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT finance_transactions_pkey PRIMARY KEY (id),
  CONSTRAINT finance_transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT finance_transactions_account_id_fkey FOREIGN KEY (account_id)
    REFERENCES public.finance_accounts(id) ON DELETE RESTRICT,
  CONSTRAINT finance_transactions_category_id_fkey FOREIGN KEY (category_id)
    REFERENCES public.finance_categories(id) ON DELETE SET NULL,
  CONSTRAINT finance_transactions_transfer_account_id_fkey FOREIGN KEY (transfer_account_id)
    REFERENCES public.finance_accounts(id) ON DELETE SET NULL,
  CONSTRAINT finance_transactions_recurring_id_fkey FOREIGN KEY (recurring_id)
    REFERENCES public.finance_recurring(id) ON DELETE SET NULL,
  -- A transfer without a second, different account is not a transfer. Guarding
  -- it here stops a half-written transfer from vanishing from both balances.
  CONSTRAINT finance_transactions_transfer_check CHECK (
    kind <> 'transfer'
    OR (transfer_account_id IS NOT NULL AND transfer_account_id <> account_id)
  )
);

ALTER TABLE public.finance_transactions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own finance transactions" ON public.finance_transactions;
CREATE POLICY "Users can manage their own finance transactions"
  ON public.finance_transactions
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS finance_transactions_user_date_idx
  ON public.finance_transactions (user_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS finance_transactions_user_account_date_idx
  ON public.finance_transactions (user_id, account_id, occurred_on DESC);
CREATE INDEX IF NOT EXISTS finance_transactions_user_category_date_idx
  ON public.finance_transactions (user_id, category_id, occurred_on DESC);

-- Posting a recurring rule is idempotent: one row per rule per due date, so a
-- retry, a double click or a second tab cannot post the same payment twice.
CREATE UNIQUE INDEX IF NOT EXISTS finance_transactions_recurring_day_idx
  ON public.finance_transactions (user_id, recurring_id, occurred_on)
  WHERE recurring_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- Budgets
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.finance_budgets (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  category_id uuid NOT NULL,
  period text NOT NULL DEFAULT 'month'
    CHECK (period = ANY (ARRAY['month'::text, 'week'::text])),
  period_start date NOT NULL,
  amount numeric(14,2) NOT NULL CHECK (amount >= 0),
  rollover boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT finance_budgets_pkey PRIMARY KEY (id),
  CONSTRAINT finance_budgets_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT finance_budgets_category_id_fkey FOREIGN KEY (category_id)
    REFERENCES public.finance_categories(id) ON DELETE CASCADE,
  CONSTRAINT finance_budgets_unique_window UNIQUE (user_id, category_id, period, period_start)
);

ALTER TABLE public.finance_budgets ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own finance budgets" ON public.finance_budgets;
CREATE POLICY "Users can manage their own finance budgets"
  ON public.finance_budgets
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS finance_budgets_user_period_idx
  ON public.finance_budgets (user_id, period_start);

-- ---------------------------------------------------------------------------
-- Investment holdings and prices
-- ---------------------------------------------------------------------------
--
-- A holding is a quantity and an average cost, not a catalogue entry. The user
-- has one row today (VUAA.MI on Borsa Italiana, held through Trading 212) and
-- the unique key on (user_id, symbol) leaves room for more symbols without
-- shipping a seed list of instruments nobody asked for.
--
-- `numeric(18,6)` for quantity because fractional shares are normal on Trading
-- 212, and three decimal places would quietly round a real position.

CREATE TABLE IF NOT EXISTS public.investment_holdings (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  symbol text NOT NULL,
  name text,
  exchange text,
  currency text NOT NULL DEFAULT 'EUR'
    CHECK (currency ~ '^[A-Z]{3}$'),
  quantity numeric(18,6) NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  avg_cost numeric(14,4) CHECK (avg_cost IS NULL OR avg_cost >= 0),
  account_id uuid,
  price_source text NOT NULL DEFAULT 'auto'
    CHECK (price_source = ANY (ARRAY['auto'::text, 'manual'::text])),
  manual_price numeric(14,4) CHECK (manual_price IS NULL OR manual_price > 0),
  manual_price_on date,
  notes text,
  is_archived boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone DEFAULT now(),
  updated_at timestamp with time zone DEFAULT now(),
  CONSTRAINT investment_holdings_pkey PRIMARY KEY (id),
  CONSTRAINT investment_holdings_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT investment_holdings_account_id_fkey FOREIGN KEY (account_id)
    REFERENCES public.finance_accounts(id) ON DELETE SET NULL,
  CONSTRAINT investment_holdings_user_symbol_key UNIQUE (user_id, symbol),
  CONSTRAINT investment_holdings_symbol_check CHECK (length(btrim(symbol)) > 0),
  -- A manual price without the date it was quoted is worse than no manual price:
  -- the UI would show a number with no idea how old it is.
  CONSTRAINT investment_holdings_manual_source_check CHECK (
    price_source <> 'manual' OR (manual_price IS NOT NULL AND manual_price_on IS NOT NULL)
  )
);

ALTER TABLE public.investment_holdings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own investment holdings" ON public.investment_holdings;
CREATE POLICY "Users can manage their own investment holdings"
  ON public.investment_holdings
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS investment_holdings_user_archived_idx
  ON public.investment_holdings (user_id, is_archived);

-- One close per symbol per day. Append-only: yesterday's close is history and
-- must not be rewritten by today's fetch. The unique key is also the upsert
-- target for the daily Edge Function, so a retry that lands twice is a no-op.
CREATE TABLE IF NOT EXISTS public.investment_prices (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  symbol text NOT NULL,
  price_date date NOT NULL,
  close numeric(14,4) NOT NULL CHECK (close > 0),
  currency text NOT NULL DEFAULT 'EUR'
    CHECK (currency ~ '^[A-Z]{3}$'),
  source text NOT NULL DEFAULT 'auto',
  fetched_at timestamp with time zone DEFAULT now(),
  CONSTRAINT investment_prices_pkey PRIMARY KEY (id),
  CONSTRAINT investment_prices_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id),
  CONSTRAINT investment_prices_user_symbol_day_key UNIQUE (user_id, symbol, price_date)
);

ALTER TABLE public.investment_prices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can manage their own investment prices" ON public.investment_prices;
CREATE POLICY "Users can manage their own investment prices"
  ON public.investment_prices
  FOR ALL
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

CREATE INDEX IF NOT EXISTS investment_prices_user_symbol_date_idx
  ON public.investment_prices (user_id, symbol, price_date DESC);

COMMENT ON TABLE public.finance_accounts IS
  'Manually maintained accounts; balance is opening_balance plus transactions';
COMMENT ON TABLE public.finance_transactions IS
  'One row per income/expense/transfer; amounts are positive and kind carries the sign';
COMMENT ON TABLE public.finance_budgets IS
  'One budget per category per period window';
COMMENT ON TABLE public.investment_holdings IS
  'Manually entered positions; the daily Edge Function only writes prices';
COMMENT ON TABLE public.investment_prices IS
  'Daily closes keyed by user, symbol and date; the Edge Function upserts here';
