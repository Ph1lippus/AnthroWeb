import { supabase, getCurrentUserId } from './supabaseClient';

/**
 * Manual money tracking.
 *
 * The data model is intentionally small: accounts hold an opening balance,
 * transactions move money, categories classify the moves, budgets put a ceiling
 * on a category for a window, and recurring rules describe a transaction that
 * repeats. Everything derived -- balances, net worth, budget usage -- is computed
 * from those rows rather than stored, so there is one source of truth.
 *
 * Amounts are stored positive and `kind` carries the sign. A transfer is one row
 * with two accounts, which is why a transfer can never be half-deleted.
 */

export type AccountKind = 'checking' | 'savings' | 'cash' | 'credit' | 'investment' | 'loan' | 'other';
export type CategoryKind = 'income' | 'expense' | 'transfer';
export type TransactionKind = 'income' | 'expense' | 'transfer';
export type BudgetPeriod = 'month' | 'week';
export type RecurringFrequency = 'daily' | 'weekly' | 'biweekly' | 'monthly' | 'quarterly' | 'yearly';

export interface FinanceAccount {
    id?: string;
    user_id?: string;
    name: string;
    kind: AccountKind;
    currency: string;
    opening_balance: number;
    institution?: string | null;
    is_archived: boolean;
    sort_order: number;
    notes?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface FinanceCategory {
    id?: string;
    user_id?: string;
    name: string;
    kind: CategoryKind;
    parent_id?: string | null;
    color?: string | null;
    icon?: string | null;
    sort_order: number;
    is_archived: boolean;
    created_at?: string;
    updated_at?: string;
}

export interface FinanceTransaction {
    id?: string;
    user_id?: string;
    account_id: string;
    category_id?: string | null;
    transfer_account_id?: string | null;
    recurring_id?: string | null;
    occurred_on: string;
    amount: number;
    kind: TransactionKind;
    payee?: string | null;
    note?: string | null;
    is_cleared: boolean;
    created_at?: string;
    updated_at?: string;
}

export interface FinanceBudget {
    id?: string;
    user_id?: string;
    category_id: string;
    period: BudgetPeriod;
    period_start: string;
    amount: number;
    rollover: boolean;
    created_at?: string;
    updated_at?: string;
}

export interface FinanceRecurring {
    id?: string;
    user_id?: string;
    account_id: string;
    category_id?: string | null;
    name: string;
    amount: number;
    kind: 'income' | 'expense';
    frequency: RecurringFrequency;
    interval_count: number;
    next_due_on: string;
    end_on?: string | null;
    auto_post: boolean;
    last_posted_on?: string | null;
    is_active: boolean;
    note?: string | null;
    created_at?: string;
    updated_at?: string;
}

export interface InvestmentHolding {
    id?: string;
    user_id?: string;
    symbol: string;
    name?: string | null;
    exchange?: string | null;
    currency: string;
    quantity: number;
    avg_cost?: number | null;
    account_id?: string | null;
    price_source: 'auto' | 'manual';
    manual_price?: number | null;
    manual_price_on?: string | null;
    notes?: string | null;
    is_archived: boolean;
    created_at?: string;
    updated_at?: string;
}

export interface InvestmentPrice {
    id?: string;
    user_id?: string;
    symbol: string;
    price_date: string;
    close: number;
    currency: string;
    source: string;
    fetched_at?: string;
}

const read = async <T>(table: string, order?: { column: string; ascending?: boolean }): Promise<T[]> => {
    const userId = await getCurrentUserId();
    if (!userId) return [];
    let query = supabase.from(table).select('*').eq('user_id', userId);
    if (order) query = query.order(order.column, { ascending: order.ascending ?? true });
    const { data, error } = await query;
    if (error) {
        console.error(`Error fetching ${table}:`, error.message);
        return [];
    }
    return (data ?? []) as T[];
};

export const getFinanceAccounts = () => read<FinanceAccount>('finance_accounts', { column: 'sort_order' });
export const getFinanceCategories = () => read<FinanceCategory>('finance_categories', { column: 'sort_order' });
export const getFinanceTransactions = () => read<FinanceTransaction>('finance_transactions', { column: 'occurred_on', ascending: false });
export const getFinanceBudgets = () => read<FinanceBudget>('finance_budgets', { column: 'period_start', ascending: false });
export const getFinanceRecurring = () => read<FinanceRecurring>('finance_recurring', { column: 'next_due_on' });
export const getInvestmentHoldings = () => read<InvestmentHolding>('investment_holdings', { column: 'symbol' });
export const getInvestmentPrices = () => read<InvestmentPrice>('investment_prices', { column: 'price_date', ascending: false });

const save = async <T extends { id?: string }>(table: string, row: Record<string, unknown>, id?: string): Promise<T> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const payload = { ...row, user_id: userId, updated_at: new Date().toISOString() };
    const query = id
        ? supabase.from(table).update(payload).eq('id', id).eq('user_id', userId)
        : supabase.from(table).insert(payload);
    const { data, error } = await query.select().single();
    if (error) {
        console.error(`Error saving ${table}:`, error.message);
        throw error;
    }
    return data as T;
};

const remove = async (table: string, id: string): Promise<void> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');
    const { error } = await supabase.from(table).delete().eq('id', id).eq('user_id', userId);
    if (error) {
        console.error(`Error deleting from ${table}:`, error.message);
        throw error;
    }
};

export const saveFinanceAccount = (row: FinanceAccount) =>
    save<FinanceAccount>('finance_accounts', row as unknown as Record<string, unknown>, row.id);
export const deleteFinanceAccount = (id: string) => remove('finance_accounts', id);

export const saveFinanceCategory = (row: FinanceCategory) =>
    save<FinanceCategory>('finance_categories', row as unknown as Record<string, unknown>, row.id);
export const deleteFinanceCategory = (id: string) => remove('finance_categories', id);

export const saveFinanceTransaction = (row: FinanceTransaction) =>
    save<FinanceTransaction>('finance_transactions', row as unknown as Record<string, unknown>, row.id);
export const deleteFinanceTransaction = (id: string) => remove('finance_transactions', id);

export const saveFinanceBudget = (row: FinanceBudget) =>
    save<FinanceBudget>('finance_budgets', row as unknown as Record<string, unknown>, row.id);
export const deleteFinanceBudget = (id: string) => remove('finance_budgets', id);

export const saveFinanceRecurring = (row: FinanceRecurring) =>
    save<FinanceRecurring>('finance_recurring', row as unknown as Record<string, unknown>, row.id);
export const deleteFinanceRecurring = (id: string) => remove('finance_recurring', id);

export const saveInvestmentHolding = (row: InvestmentHolding) =>
    save<InvestmentHolding>('investment_holdings', row as unknown as Record<string, unknown>, row.id);
export const deleteInvestmentHolding = (id: string) => remove('investment_holdings', id);

// ---------------------------------------------------------------------------
// Derived values
// ---------------------------------------------------------------------------

/** How one transaction moves one account's balance. Transfers move both ends. */
export const transactionDelta = (txn: FinanceTransaction, accountId: string): number => {
    if (txn.kind === 'transfer') {
        if (txn.account_id === accountId) return -txn.amount;
        if (txn.transfer_account_id === accountId) return txn.amount;
        return 0;
    }
    return txn.kind === 'income' ? txn.amount : -txn.amount;
};

export const accountBalance = (
    account: FinanceAccount,
    transactions: FinanceTransaction[],
): number => {
    let balance = Number(account.opening_balance) || 0;
    for (const txn of transactions) {
        if (txn.account_id === account.id || txn.transfer_account_id === account.id) {
            balance += transactionDelta(txn, account.id!);
        }
    }
    return balance;
};

export const netWorth = (accounts: FinanceAccount[], transactions: FinanceTransaction[]): number =>
    accounts
        .filter(account => !account.is_archived)
        .reduce((sum, account) => sum + accountBalance(account, transactions), 0);

export interface PeriodTotals {
    income: number;
    expense: number;
    net: number;
}

/** Income and expense for a window, with transfers excluded from both sides. */
export const periodTotals = (
    transactions: FinanceTransaction[],
    from: string,
    to: string,
): PeriodTotals => {
    let income = 0;
    let expense = 0;
    for (const txn of transactions) {
        if (txn.occurred_on < from || txn.occurred_on > to) continue;
        if (txn.kind === 'income') income += txn.amount;
        else if (txn.kind === 'expense') expense += txn.amount;
    }
    return { income, expense, net: income - expense };
};

/** Spend per category in a window, for budget bars and the category breakdown. */
export const categorySpend = (
    transactions: FinanceTransaction[],
    from: string,
    to: string,
): Map<string, number> => {
    const spend = new Map<string, number>();
    for (const txn of transactions) {
        if (txn.kind !== 'expense' || !txn.category_id) continue;
        if (txn.occurred_on < from || txn.occurred_on > to) continue;
        spend.set(txn.category_id, (spend.get(txn.category_id) ?? 0) + txn.amount);
    }
    return spend;
};

export const latestPriceFor = (
    prices: InvestmentPrice[],
    symbol: string,
): InvestmentPrice | null => {
    let latest: InvestmentPrice | null = null;
    for (const price of prices) {
        if (price.symbol !== symbol) continue;
        if (!latest
            || price.price_date > latest.price_date
            || (price.price_date === latest.price_date
                && (price.fetched_at ?? '') > (latest.fetched_at ?? ''))
        ) latest = price;
    }
    return latest;
};

/** Null when an automatically priced holding has no price yet (never a fake 0). */
export const holdingValue = (
    holding: InvestmentHolding,
    price: InvestmentPrice | null,
): number | null => {
    const unit = holding.price_source === 'manual' ? holding.manual_price : price?.close;
    if (unit == null || !Number.isFinite(Number(unit)) || Number(unit) <= 0) return null;
    return Number(unit) * (Number(holding.quantity) || 0);
};

export const holdingCost = (holding: InvestmentHolding): number =>
    (Number(holding.avg_cost) || 0) * (Number(holding.quantity) || 0);

/** The first and last day of the month containing `date`, as ISO strings. */
export const monthWindow = (date: string): { from: string; to: string; start: string } => {
    const d = new Date(`${date}T00:00:00`);
    const from = new Date(d.getFullYear(), d.getMonth(), 1);
    const to = new Date(d.getFullYear(), d.getMonth() + 1, 0);
    const iso = (value: Date) =>
        `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
    return { from: iso(from), to: iso(to), start: iso(from) };
};

export const weekdayOrMonthStart = (date: string, period: BudgetPeriod): string => {
    if (period === 'month') return monthWindow(date).start;
    const d = new Date(`${date}T00:00:00`);
    const day = (d.getDay() + 6) % 7; // Monday = 0
    d.setDate(d.getDate() - day);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Advance a due date by one interval. Used when posting a recurring rule. */
export const advanceDueDate = (due: string, frequency: RecurringFrequency, interval: number): string => {
    const d = new Date(`${due}T00:00:00`);
    const count = Math.max(1, interval);
    switch (frequency) {
        case 'daily': d.setDate(d.getDate() + count); break;
        case 'weekly': d.setDate(d.getDate() + 7 * count); break;
        case 'biweekly': d.setDate(d.getDate() + 14 * count); break;
        case 'monthly': d.setMonth(d.getMonth() + count); break;
        case 'quarterly': d.setMonth(d.getMonth() + 3 * count); break;
        case 'yearly': d.setFullYear(d.getFullYear() + count); break;
    }
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * Post every due occurrence of a recurring rule.
 *
 * The unique partial index on (user_id, recurring_id, occurred_on) makes the
 * insert idempotent: a retry collides instead of paying twice. The rule's
 * `next_due_on` is advanced in the same call so the same occurrence is not
 * walked again on the next press.
 */
export const postDueRecurring = async (
    rule: FinanceRecurring,
    today: string,
): Promise<number> => {
    const userId = await getCurrentUserId();
    if (!userId) throw new Error('No user found');

    let due = rule.next_due_on;
    let posted = 0;
    // A bounded loop: a rule left unused for years should not post thousands of
    // rows in one click. Anything older than a year is caught up on the next press.
    for (let guard = 0; guard < 366 && due <= today; guard += 1) {
        if (rule.end_on && due > rule.end_on) break;
        const { error } = await supabase.from('finance_transactions').insert({
            user_id: userId,
            account_id: rule.account_id,
            category_id: rule.category_id ?? null,
            recurring_id: rule.id,
            occurred_on: due,
            amount: rule.amount,
            kind: rule.kind,
            payee: rule.name,
            is_cleared: true,
        });
        // 23505 is the unique violation that means this occurrence already exists.
        // Any other error is real and should stop the walk.
        if (error && error.code !== '23505') throw error;
        if (!error) posted += 1;
        due = advanceDueDate(due, rule.frequency, rule.interval_count);
    }

    const { error: ruleError } = await supabase
        .from('finance_recurring')
        .update({
            next_due_on: due,
            last_posted_on: today,
            updated_at: new Date().toISOString(),
        })
        .eq('id', rule.id)
        .eq('user_id', userId);
    if (ruleError) throw ruleError;
    return posted;
};

/**
 * Ask the Edge Function to fetch today's close for every auto-priced holding.
 *
 * Returns the number of prices written, or throws with a readable message when
 * the function is not deployed. The caller keeps showing the last cached price
 * either way, so a failure is a stale badge rather than a broken page.
 */
export const refreshInvestmentPrices = async (): Promise<number> => {
    const { data, error } = await supabase.functions.invoke('refresh-investment-prices', {
        body: {},
    });
    if (error) throw new Error(error.message || 'The price refresh function is not available.');
    return Number((data as { updated?: number } | null)?.updated ?? 0);
};
