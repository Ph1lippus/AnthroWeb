import React, { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
    ArrowDownLeft, ArrowUpRight, Landmark, PiggyBank, Plus, RefreshCw, Trash2, TrendingUp, X,
} from 'lucide-react';
import Title from '../Components/Title';
import { useFinance } from '../hooks/useFinance';
import { useUserSettings } from '../hooks/useUserSettings';
import {
    accountBalance, categorySpend, deleteFinanceAccount, deleteFinanceBudget,
    deleteFinanceCategory, deleteFinanceRecurring, deleteFinanceTransaction,
    deleteInvestmentHolding, holdingCost, holdingValue, latestPriceFor,
    monthWindow, netWorth, periodTotals, postDueRecurring, refreshInvestmentPrices,
    saveFinanceAccount, saveFinanceBudget, saveFinanceCategory,
    saveFinanceRecurring, saveFinanceTransaction, saveInvestmentHolding,
    weekdayOrMonthStart,
} from '../services/financeService';
import type {
    AccountKind, BudgetPeriod, CategoryKind, FinanceAccount,
    FinanceTransaction, InvestmentHolding, RecurringFrequency, TransactionKind,
} from '../services/financeService';
import { todayString } from '../utils/dates';
import { queryKeys } from '../utils/queryKeys';
import { useConfirmModal } from '../hooks/useConfirmModal';

type MoneyTab = 'overview' | 'transactions' | 'budgets' | 'recurring' | 'investments';

const ACCOUNT_KINDS: AccountKind[] = ['checking', 'savings', 'cash', 'credit', 'investment', 'loan', 'other'];
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'SEK', 'PLN'];
const TABS: Array<[MoneyTab, string]> = [
    ['overview', 'Overview'],
    ['transactions', 'Transactions'],
    ['budgets', 'Budgets'],
    ['recurring', 'Recurring'],
    ['investments', 'Investments'],
];
const kindLabel = (kind: AccountKind): string => kind.charAt(0).toUpperCase() + kind.slice(1);

const money = (value: number, currency = 'EUR'): string =>
    new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(value);

const today = todayString();
const thisMonth = monthWindow(today);

const blankAccount = (): FinanceAccount => ({
    name: '', kind: 'checking', currency: 'EUR', opening_balance: 0,
    institution: '', is_archived: false, sort_order: 0,
});

const blankTransaction = (accountId: string): FinanceTransaction => ({
    account_id: accountId, category_id: null, transfer_account_id: null,
    occurred_on: today, amount: 0, kind: 'expense', payee: '', note: '', is_cleared: true,
});

const blankHolding = (): InvestmentHolding => ({
    symbol: '', name: '', exchange: '', currency: 'EUR', quantity: 0, avg_cost: null,
    price_source: 'auto', manual_price: null, manual_price_on: null, is_archived: false,
});

const MoneyPage: React.FC = () => {
    const queryClient = useQueryClient();
    const { showConfirm } = useConfirmModal();
    const { settings } = useUserSettings();
    const { accounts, categories, transactions, budgets, recurring, holdings, prices } = useFinance();
    const currency = settings?.display_currency ?? 'EUR';
    const [tab, setTab] = useState<MoneyTab>('overview');
    const [busy, setBusy] = useState(false);

    const [accountOpen, setAccountOpen] = useState(false);
    const [accountDraft, setAccountDraft] = useState<FinanceAccount>(blankAccount());
    const [accountBalanceText, setAccountBalanceText] = useState('0');

    const [txnDraft, setTxnDraft] = useState<FinanceTransaction | null>(null);
    const [categoryName, setCategoryName] = useState('');
    const [categoryKind, setCategoryKind] = useState<CategoryKind>('expense');
    const [categoriesOpen, setCategoriesOpen] = useState(false);

    const [budgetDraft, setBudgetDraft] = useState({ category_id: '', amount: '', period: 'month' as BudgetPeriod });

    const [recurringDraft, setRecurringDraft] = useState({
        name: '', account_id: '', category_id: '', amount: '', kind: 'expense' as 'income' | 'expense',
        frequency: 'monthly' as RecurringFrequency, interval_count: 1, next_due_on: today,
    });

    const [holdingOpen, setHoldingOpen] = useState(false);
    const [holdingDraft, setHoldingDraft] = useState<InvestmentHolding>(blankHolding());
    const [holdingQtyText, setHoldingQtyText] = useState('0');

    const activeAccounts = useMemo(() => accounts.filter(account => !account.is_archived), [accounts]);
    const net = useMemo(() => netWorth(accounts, transactions), [accounts, transactions]);
    const monthTotals = useMemo(() => periodTotals(transactions, thisMonth.from, thisMonth.to), [transactions]);
    const spendByCategory = useMemo(() => categorySpend(transactions, thisMonth.from, thisMonth.to), [transactions]);
    const holdingsValue = useMemo(
        () => holdings.reduce((sum, holding) => sum + holdingValue(holding, latestPriceFor(prices, holding.symbol)), 0),
        [holdings, prices],
    );

    const refresh = async () => {
        await Promise.all([
            queryClient.invalidateQueries({ queryKey: queryKeys.financeAccounts }),
            queryClient.invalidateQueries({ queryKey: queryKeys.financeCategories }),
            queryClient.invalidateQueries({ queryKey: queryKeys.financeTransactions }),
            queryClient.invalidateQueries({ queryKey: queryKeys.financeBudgets }),
            queryClient.invalidateQueries({ queryKey: queryKeys.financeRecurring }),
            queryClient.invalidateQueries({ queryKey: queryKeys.investmentHoldings }),
            queryClient.invalidateQueries({ queryKey: queryKeys.investmentPrices }),
        ]);
    };

    const run = async (action: () => Promise<unknown>) => {
        setBusy(true);
        try {
            await action();
            await refresh();
        } finally {
            setBusy(false);
        }
    };

    const submitAccount = async () => {
        if (!accountDraft.name.trim() || busy) return;
        const opening_balance = Number(accountBalanceText.replace(',', '.'));
        await run(() => saveFinanceAccount({
            ...accountDraft,
            opening_balance: Number.isFinite(opening_balance) ? opening_balance : 0,
        }));
        setAccountDraft(blankAccount());
        setAccountBalanceText('0');
        setAccountOpen(false);
    };

    const submitTransaction = async () => {
        if (!txnDraft || busy) return;
        const amount = Number(txnDraft.amount);
        if (!(amount > 0) || !txnDraft.account_id) return;
        const isTransfer = txnDraft.kind === 'transfer';
        await run(() => saveFinanceTransaction({
            ...txnDraft,
            amount,
            category_id: isTransfer ? null : txnDraft.category_id || null,
            transfer_account_id: isTransfer ? txnDraft.transfer_account_id || null : null,
        }));
        setTxnDraft(null);
    };

    const submitCategory = async () => {
        if (!categoryName.trim() || busy) return;
        await run(() => saveFinanceCategory({
            name: categoryName.trim(), kind: categoryKind, sort_order: categories.length, is_archived: false,
        }));
        setCategoryName('');
    };

    const submitBudget = async () => {
        const amount = Number(budgetDraft.amount);
        if (!budgetDraft.category_id || !Number.isFinite(amount) || amount < 0 || busy) return;
        await run(() => saveFinanceBudget({
            category_id: budgetDraft.category_id,
            period: budgetDraft.period,
            period_start: weekdayOrMonthStart(today, budgetDraft.period),
            amount,
            rollover: false,
        }));
        setBudgetDraft({ category_id: '', amount: '', period: 'month' });
    };

    const submitRecurring = async () => {
        const amount = Number(recurringDraft.amount);
        if (!recurringDraft.name.trim() || !recurringDraft.account_id || !(amount > 0) || busy) return;
        await run(() => saveFinanceRecurring({
            name: recurringDraft.name.trim(),
            account_id: recurringDraft.account_id,
            category_id: recurringDraft.category_id || null,
            amount,
            kind: recurringDraft.kind,
            frequency: recurringDraft.frequency,
            interval_count: recurringDraft.interval_count,
            next_due_on: recurringDraft.next_due_on,
            auto_post: false,
            is_active: true,
        }));
        setRecurringDraft({
            name: '', account_id: '', category_id: '', amount: '', kind: 'expense',
            frequency: 'monthly', interval_count: 1, next_due_on: today,
        });
    };

    const submitHolding = async () => {
        if (!holdingDraft.symbol.trim() || busy) return;
        const quantity = Number(holdingQtyText.replace(',', '.'));
        await run(() => saveInvestmentHolding({
            ...holdingDraft,
            symbol: holdingDraft.symbol.trim().toUpperCase(),
            quantity: Number.isFinite(quantity) ? quantity : 0,
        }));
        setHoldingDraft(blankHolding());
        setHoldingQtyText('0');
        setHoldingOpen(false);
    };

    const confirmDelete = (title: string, action: () => Promise<unknown>) => {
        showConfirm({
            title,
            confirmLabel: 'Delete',
            danger: true,
            onConfirm: () => run(action),
            onCancel: () => undefined,
        });
    };

    const categoryName_ = (id?: string | null) =>
        categories.find(category => category.id === id)?.name ?? 'Uncategorised';
    const accountName = (id?: string | null) =>
        accounts.find(account => account.id === id)?.name ?? 'Unknown account';

    const field = (label: string, control: React.ReactNode, wide = false) => (
        <label className={`domain-field${wide ? ' domain-field--wide' : ''}`}>
            <span className="form-label">{label}</span>
            {control}
        </label>
    );

    return (
        <>
            <Title title="Money" />
            <div className="daily-logs-page-wrapper">
                <div className="dashboard-section daily-logs-section money-section">
                    <div className="daily-logs-card">
                        <div className="daily-log-score-col">
                            <div className="money-hero-card">
                                <span className="money-hero-eyebrow">Net worth</span>
                                <span className="money-hero-value">{money(net, currency)}</span>
                                <div className="money-hero-lines">
                                    <div>
                                        <span>This month</span>
                                        <strong className={monthTotals.net >= 0 ? 'money-gain' : 'money-loss'}>
                                            {money(monthTotals.net, currency)}
                                        </strong>
                                    </div>
                                    <div>
                                        <span>Income</span>
                                        <strong className="money-gain">{money(monthTotals.income, currency)}</strong>
                                    </div>
                                    <div>
                                        <span>Spent</span>
                                        <strong>{money(monthTotals.expense, currency)}</strong>
                                    </div>
                                    <div>
                                        <span>Investments</span>
                                        <strong>{money(holdingsValue, currency)}</strong>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="daily-log-form">
                            <div className="daily-log-main">
                                <div className="daily-log-daynav money-tabs-row">
                                    <div className="tabs" role="tablist" aria-label="Money sections">
                                        {TABS.map(([id, label]) => (
                                            <button
                                                key={id}
                                                type="button"
                                                role="tab"
                                                aria-selected={tab === id}
                                                className={`tab${tab === id ? ' tab--active' : ''}`}
                                                onClick={() => setTab(id)}
                                            >
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                {tab === 'overview' && (
                                    <div className="daily-log-puzzle">
                                        <div className="daily-log-col">
                                            <div className="card puzzle-card">
                                                <div className="card-header">
                                                    <h3 className="card-title">
                                                        <Landmark size={14} aria-hidden="true" /> Accounts
                                                    </h3>
                                                    <span className="text-sm opacity-70 ml-2">
                                                        {activeAccounts.length}
                                                    </span>
                                                </div>
                                                <div className="card-body">
                                                    {activeAccounts.length === 0 ? (
                                                        <p className="domain-empty">
                                                            No accounts yet. Add one on the right to start tracking.
                                                        </p>
                                                    ) : (
                                                        <ul className="money-account-list">
                                                            {activeAccounts.map(account => (
                                                                <li key={account.id} className="money-account-row">
                                                                    <div className="money-account-main">
                                                                        <span className="money-account-name">{account.name}</span>
                                                                        <span className="money-account-kind">
                                                                            {account.kind}
                                                                            {account.institution ? ` · ${account.institution}` : ''}
                                                                        </span>
                                                                    </div>
                                                                    <span className="money-account-balance">
                                                                        {money(accountBalance(account, transactions), account.currency)}
                                                                    </span>
                                                                    <button
                                                                        type="button"
                                                                        className="book-action-btn book-action-btn--danger"
                                                                        onClick={() => confirmDelete(`Delete ${account.name}?`, () => deleteFinanceAccount(account.id!))}
                                                                        aria-label={`Delete ${account.name}`}
                                                                    >
                                                                        <Trash2 size={13} />
                                                                    </button>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="daily-log-col">
                                            <div className="card puzzle-card">
                                                <div className="card-header">
                                                    <h3 className="card-title">
                                                        <PiggyBank size={14} aria-hidden="true" /> Investments
                                                    </h3>
                                                    <button
                                                        type="button"
                                                        className="btn-secondary"
                                                        style={{ marginLeft: 'auto' }}
                                                        onClick={() => {
                                                            setTab('investments');
                                                            setHoldingOpen(true);
                                                        }}
                                                    >
                                                        Manage
                                                    </button>
                                                </div>
                                                <div className="card-body">
                                                    <div className="money-invest-summary">
                                                        <span className="money-invest-value">
                                                            {money(holdingsValue, currency)}
                                                        </span>
                                                        <span className="domain-hint">
                                                            {holdings.reduce((sum, holding) => sum + holdingCost(holding), 0) > 0
                                                                ? `cost ${money(holdings.reduce((sum, holding) => sum + holdingCost(holding), 0), currency)}`
                                                                : 'no cost basis entered'}
                                                        </span>
                                                    </div>
                                                    {holdings.length === 0 && (
                                                        <p className="domain-empty">
                                                            One holding, entered by hand, is enough to start.
                                                        </p>
                                                    )}
                                                </div>
                                            </div>

                                            <div className="card puzzle-card">
                                                <div className="card-header">
                                                    <h3 className="card-title">Recent</h3>
                                                    <button
                                                        type="button"
                                                        className="btn-secondary"
                                                        style={{ marginLeft: 'auto' }}
                                                        onClick={() => setTab('transactions')}
                                                    >
                                                        All
                                                    </button>
                                                </div>
                                                <div className="card-body">
                                                    {transactions.length === 0 ? (
                                                        <p className="domain-empty">No transactions yet.</p>
                                                    ) : (
                                                        <ul className="money-txns">
                                                            {transactions.slice(0, 8).map(txn => (
                                                                <li key={txn.id} className="money-txn">
                                                                    <span className={`money-txn-kind money-txn-kind--${txn.kind}`}>
                                                                        {txn.kind === 'income'
                                                                            ? <ArrowUpRight size={13} />
                                                                            : txn.kind === 'transfer'
                                                                                ? <RefreshCw size={13} />
                                                                                : <ArrowDownLeft size={13} />}
                                                                    </span>
                                                                    <div className="money-txn-main">
                                                                        <span className="money-txn-payee">
                                                                            {txn.payee || categoryName_(txn.category_id)}
                                                                        </span>
                                                                        <span className="money-txn-meta">
                                                                            {txn.occurred_on} · {accountName(txn.account_id)}
                                                                        </span>
                                                                    </div>
                                                                    <span className={`money-txn-amount money-txn-amount--${txn.kind}`}>
                                                                        {txn.kind === 'expense' ? '−' : txn.kind === 'income' ? '+' : ''}
                                                                        {money(txn.amount, currency)}
                                                                    </span>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {tab === 'transactions' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">Recent transactions</h3>
                                            <span className="text-sm opacity-70 ml-2">{transactions.length}</span>
                                        </div>
                                        <div className="card-body">
                                            {transactions.length === 0 ? (
                                                <p className="domain-empty">No transactions yet.</p>
                                            ) : (
                                                <ul className="money-txns">
                                                    {transactions.slice(0, 100).map(txn => (
                                                        <li key={txn.id} className="money-txn">
                                                            <span className={`money-txn-kind money-txn-kind--${txn.kind}`}>
                                                                {txn.kind === 'income'
                                                                    ? <ArrowUpRight size={13} />
                                                                    : txn.kind === 'transfer'
                                                                        ? <RefreshCw size={13} />
                                                                        : <ArrowDownLeft size={13} />}
                                                            </span>
                                                            <div className="money-txn-main">
                                                                <span className="money-txn-payee">
                                                                    {txn.payee || categoryName_(txn.category_id)}
                                                                </span>
                                                                <span className="money-txn-meta">
                                                                    {txn.occurred_on} · {accountName(txn.account_id)}
                                                                    {txn.kind === 'transfer'
                                                                        ? ` → ${accountName(txn.transfer_account_id)}`
                                                                        : ` · ${categoryName_(txn.category_id)}`}
                                                                </span>
                                                            </div>
                                                            <span className={`money-txn-amount money-txn-amount--${txn.kind}`}>
                                                                {txn.kind === 'expense' ? '−' : txn.kind === 'income' ? '+' : ''}
                                                                {money(txn.amount, currency)}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                className="book-action-btn book-action-btn--danger"
                                                                onClick={() => confirmDelete('Delete this transaction?', () => deleteFinanceTransaction(txn.id!))}
                                                                aria-label="Delete transaction"
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {tab === 'budgets' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">Budgets</h3>
                                            <span className="text-sm opacity-70 ml-2">{budgets.length}</span>
                                        </div>
                                        <div className="card-body">
                                            {budgets.length === 0 ? (
                                                <p className="domain-empty">No budgets yet. Set one on the right.</p>
                                            ) : (
                                                <ul className="money-budgets">
                                                    {budgets.map(budget => {
                                                        const spent = spendByCategory.get(budget.category_id) ?? 0;
                                                        const ratio = budget.amount > 0 ? Math.min(spent / budget.amount, 1) : 0;
                                                        return (
                                                            <li key={budget.id} className="money-budget">
                                                                <div className="money-budget-head">
                                                                    <span>{categoryName_(budget.category_id)}</span>
                                                                    <span>{money(spent, currency)} / {money(budget.amount, currency)}</span>
                                                                    <button
                                                                        type="button"
                                                                        className="book-action-btn book-action-btn--danger"
                                                                        onClick={() => confirmDelete('Delete this budget?', () => deleteFinanceBudget(budget.id!))}
                                                                        aria-label="Delete budget"
                                                                    >
                                                                        <Trash2 size={13} />
                                                                    </button>
                                                                </div>
                                                                <div className="money-budget-track">
                                                                    <span
                                                                        style={{ width: `${ratio * 100}%` }}
                                                                        className={spent > budget.amount ? 'over' : undefined}
                                                                    />
                                                                </div>
                                                            </li>
                                                        );
                                                    })}
                                                </ul>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {tab === 'recurring' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">Recurring rules</h3>
                                            <span className="text-sm opacity-70 ml-2">{recurring.length}</span>
                                        </div>
                                        <div className="card-body">
                                            {recurring.length === 0 ? (
                                                <p className="domain-empty">No recurring rules yet. Add one on the right.</p>
                                            ) : (
                                                <ul className="money-recurring">
                                                    {recurring.map(rule => (
                                                        <li key={rule.id} className="money-recurring-item">
                                                            <div>
                                                                <span className="money-recurring-name">{rule.name}</span>
                                                                <span className="money-recurring-meta">
                                                                    {money(rule.amount, currency)} · {rule.frequency} · next {rule.next_due_on} · {accountName(rule.account_id)}
                                                                </span>
                                                            </div>
                                                            <button
                                                                type="button"
                                                                className="btn-secondary"
                                                                disabled={busy}
                                                                onClick={() => void run(() => postDueRecurring(rule, today))}
                                                            >
                                                                Post due
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="book-action-btn book-action-btn--danger"
                                                                onClick={() => confirmDelete(`Delete ${rule.name}?`, () => deleteFinanceRecurring(rule.id!))}
                                                                aria-label={`Delete ${rule.name}`}
                                                            >
                                                                <Trash2 size={13} />
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {tab === 'investments' && (
                                    <div className="daily-log-puzzle">
                                        <div className="daily-log-col">
                                            <div className="card puzzle-card">
                                                <div className="card-header">
                                                    <h3 className="card-title">
                                                        <TrendingUp size={14} aria-hidden="true" /> Holdings
                                                    </h3>
                                                    <span className="text-sm opacity-70 ml-2">{holdings.length}</span>
                                                </div>
                                                <div className="card-body">
                                                    {holdings.length === 0 ? (
                                                        <p className="domain-empty">
                                                            No holdings yet. Add VUAA.MI with the quantity from your broker.
                                                        </p>
                                                    ) : (
                                                        <ul className="money-holdings">
                                                            {holdings.map(holding => {
                                                                const price = latestPriceFor(prices, holding.symbol);
                                                                const value = holdingValue(holding, price);
                                                                const cost = holdingCost(holding);
                                                                const gain = cost > 0 ? value - cost : null;
                                                                return (
                                                                    <li key={holding.id} className="money-holding">
                                                                        <div className="money-holding-main">
                                                                            <span className="money-holding-symbol">{holding.symbol}</span>
                                                                            <span className="money-holding-name">
                                                                                {holding.name || holding.exchange || 'Holding'}
                                                                            </span>
                                                                        </div>
                                                                        <div className="money-holding-numbers">
                                                                            <span>
                                                                                {holding.quantity} ×{' '}
                                                                                {holding.price_source === 'manual'
                                                                                    ? holding.manual_price
                                                                                    : price?.close ?? '—'}{' '}
                                                                                {holding.currency}
                                                                            </span>
                                                                            <span className="money-holding-value">
                                                                                {money(value, holding.currency)}
                                                                            </span>
                                                                            {gain != null && (
                                                                                <span className={gain >= 0 ? 'money-gain' : 'money-loss'}>
                                                                                    {gain >= 0 ? '+' : ''}{money(gain, holding.currency)}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <button
                                                                            type="button"
                                                                            className="book-action-btn book-action-btn--danger"
                                                                            onClick={() => confirmDelete(`Delete ${holding.symbol}?`, () => deleteInvestmentHolding(holding.id!))}
                                                                            aria-label={`Delete ${holding.symbol}`}
                                                                        >
                                                                            <Trash2 size={13} />
                                                                        </button>
                                                                    </li>
                                                                );
                                                            })}
                                                        </ul>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="daily-log-col">
                                            <div className="card puzzle-card">
                                                <div className="card-header">
                                                    <h3 className="card-title">Latest prices</h3>
                                                </div>
                                                <div className="card-body">
                                                    {prices.length === 0 ? (
                                                        <p className="domain-empty">
                                                            No prices stored. Refresh, or enter a manual price on the holding.
                                                        </p>
                                                    ) : (
                                                        <ul className="money-prices">
                                                            {Array.from(new Set(prices.map(price => price.symbol))).map(symbol => {
                                                                const price = latestPriceFor(prices, symbol);
                                                                if (!price) return null;
                                                                const ageDays = Math.round(
                                                                    (new Date(`${today}T00:00:00`).getTime()
                                                                        - new Date(`${price.price_date}T00:00:00`).getTime()) / 86_400_000,
                                                                );
                                                                return (
                                                                    <li key={symbol}>
                                                                        <span>{symbol}</span>
                                                                        <span>{money(price.close, price.currency)}</span>
                                                                        <span className={ageDays > 3 ? 'money-stale' : undefined}>
                                                                            {price.price_date}{ageDays > 3 ? ' · stale' : ''}
                                                                        </span>
                                                                    </li>
                                                                );
                                                            })}
                                                        </ul>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="daily-log-habits daily-log-col">
                                {tab === 'overview' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">Add account</h3>
                                            <button
                                                type="button"
                                                className={`book-action-btn${accountOpen ? ' book-action-btn--on' : ''}`}
                                                style={{ marginLeft: 'auto' }}
                                                onClick={() => setAccountOpen(open => {
                                                    const next = !open;
                                                    if (next) {
                                                        setAccountDraft(prev => {
                                                            const name = prev.name.trim() ? prev.name : kindLabel(prev.kind);
                                                            return { ...prev, name };
                                                        });
                                                        setAccountBalanceText(prev => prev || '0');
                                                    }
                                                    return next;
                                                })}
                                                data-tip={accountOpen ? 'Hide form' : 'Show form'}
                                                aria-label={accountOpen ? 'Hide form' : 'Show form'}
                                            >
                                                {accountOpen ? <X size={14} /> : <Plus size={14} />}
                                            </button>
                                        </div>
                                        {accountOpen ? (
                                            <div className="card-body">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={accountDraft.name}
                                                        onChange={event => setAccountDraft({ ...accountDraft, name: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Name</label>
                                                </div>
                                                <div className="grid grid-cols-2 gap-4">
                                                    {field('Kind', (
                                                        <select
                                                            className="form-control"
                                                            value={accountDraft.kind}
                                                            onChange={event => {
                                                                const nextKind = event.target.value as AccountKind;
                                                                setAccountDraft(prev => {
                                                                    const prevAuto = kindLabel(prev.kind);
                                                                    const shouldAutofill = !prev.name.trim() || prev.name === prevAuto;
                                                                    return {
                                                                        ...prev,
                                                                        kind: nextKind,
                                                                        name: shouldAutofill ? kindLabel(nextKind) : prev.name,
                                                                    };
                                                                });
                                                            }}
                                                        >
                                                            {ACCOUNT_KINDS.map(kind => <option key={kind} value={kind}>{kindLabel(kind)}</option>)}
                                                        </select>
                                                    ))}
                                                    {field('Currency', (
                                                        <select
                                                            className="form-control"
                                                            value={accountDraft.currency}
                                                            onChange={event => setAccountDraft({ ...accountDraft, currency: event.target.value })}
                                                        >
                                                            {CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}
                                                        </select>
                                                    ))}
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        inputMode="decimal"
                                                        value={accountBalanceText}
                                                        onChange={event => setAccountBalanceText(event.target.value)}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Opening balance</label>
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={accountDraft.institution ?? ''}
                                                        onChange={event => setAccountDraft({ ...accountDraft, institution: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Institution</label>
                                                </div>
                                                <div className="domain-actions">
                                                    <button type="button" className="btn-secondary" onClick={() => { setAccountDraft(blankAccount()); setAccountBalanceText('0'); }}>
                                                        Clear
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-primary"
                                                        onClick={() => void submitAccount()}
                                                        disabled={busy || !accountDraft.name.trim()}
                                                    >
                                                        Save account
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="card-body">
                                                <p className="domain-hint">
                                                    Manual accounts only - nothing connects to a bank.
                                                </p>
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => {
                                                        const draft = blankAccount();
                                                        setAccountDraft({ ...draft, name: kindLabel(draft.kind) });
                                                        setAccountBalanceText('0');
                                                        setAccountOpen(true);
                                                    }}
                                                >
                                                    New account
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {tab === 'transactions' && (
                                    <>
                                        <div className="card puzzle-card">
                                            <div className="card-header">
                                                <h3 className="card-title">New transaction</h3>
                                                {txnDraft && (
                                                    <button
                                                        type="button"
                                                        className="book-action-btn"
                                                        style={{ marginLeft: 'auto' }}
                                                        onClick={() => setTxnDraft(null)}
                                                        aria-label="Close"
                                                    >
                                                        <X size={14} />
                                                    </button>
                                                )}
                                            </div>
                                            <div className="card-body">
                                                {!txnDraft ? (
                                                    <button
                                                        type="button"
                                                        className="btn-primary"
                                                        onClick={() => setTxnDraft(blankTransaction(activeAccounts[0]?.id ?? ''))}
                                                    >
                                                        <Plus size={14} /> Add transaction
                                                    </button>
                                                ) : (
                                                    <>
                                                        <div className="grid grid-cols-2 gap-4">
                                                            {field('Kind', (
                                                                <select
                                                                    className="form-control"
                                                                    value={txnDraft.kind}
                                                                    onChange={event => setTxnDraft({ ...txnDraft, kind: event.target.value as TransactionKind })}
                                                                >
                                                                    <option value="expense">Expense</option>
                                                                    <option value="income">Income</option>
                                                                    <option value="transfer">Transfer</option>
                                                                </select>
                                                            ))}
                                                            {field('Date', (
                                                                <input
                                                                    type="date"
                                                                    className="form-control"
                                                                    value={txnDraft.occurred_on}
                                                                    onChange={event => setTxnDraft({ ...txnDraft, occurred_on: event.target.value })}
                                                                />
                                                            ))}
                                                        </div>
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                inputMode="decimal"
                                                                value={txnDraft.amount || ''}
                                                                onChange={event => setTxnDraft({ ...txnDraft, amount: Number(event.target.value) || 0 })}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">
                                                                Amount<span className="scored-input-goal-inline">{currency}</span>
                                                            </label>
                                                        </div>
                                                        {field(txnDraft.kind === 'transfer' ? 'From' : 'Account', (
                                                            <select
                                                                className="form-control"
                                                                value={txnDraft.account_id}
                                                                onChange={event => setTxnDraft({ ...txnDraft, account_id: event.target.value })}
                                                            >
                                                                <option value="">Choose…</option>
                                                                {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                                                            </select>
                                                        ), true)}
                                                        {txnDraft.kind === 'transfer'
                                                            ? field('To', (
                                                                <select
                                                                    className="form-control"
                                                                    value={txnDraft.transfer_account_id ?? ''}
                                                                    onChange={event => setTxnDraft({ ...txnDraft, transfer_account_id: event.target.value || null })}
                                                                >
                                                                    <option value="">Choose…</option>
                                                                    {accounts
                                                                        .filter(account => account.id !== txnDraft.account_id)
                                                                        .map(account => (
                                                                            <option key={account.id} value={account.id}>{account.name}</option>
                                                                        ))}
                                                                </select>
                                                            ), true)
                                                            : field('Category', (
                                                                <select
                                                                    className="form-control"
                                                                    value={txnDraft.category_id ?? ''}
                                                                    onChange={event => setTxnDraft({ ...txnDraft, category_id: event.target.value || null })}
                                                                >
                                                                    <option value="">Uncategorised</option>
                                                                    {categories
                                                                        .filter(category => category.kind === txnDraft.kind)
                                                                        .map(category => (
                                                                            <option key={category.id} value={category.id}>{category.name}</option>
                                                                        ))}
                                                                </select>
                                                            ), true)}
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                value={txnDraft.payee ?? ''}
                                                                onChange={event => setTxnDraft({ ...txnDraft, payee: event.target.value })}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">Payee</label>
                                                        </div>
                                                        <div className="domain-actions">
                                                            <button type="button" className="btn-secondary" onClick={() => setTxnDraft(null)}>
                                                                Cancel
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="btn-primary"
                                                                onClick={() => void submitTransaction()}
                                                                disabled={busy || !(txnDraft.amount > 0) || !txnDraft.account_id}
                                                            >
                                                                Save
                                                            </button>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        </div>

                                        <div className="card puzzle-card">
                                            <div className="card-header">
                                                <h3 className="card-title">Categories</h3>
                                                <button
                                                    type="button"
                                                    className="btn-secondary"
                                                    style={{ marginLeft: 'auto' }}
                                                    onClick={() => setCategoriesOpen(open => !open)}
                                                >
                                                    {categoriesOpen ? 'Hide' : 'Manage'}
                                                </button>
                                            </div>
                                            <div className="card-body">
                                                {categories.length === 0 && (
                                                    <p className="domain-empty">No categories yet.</p>
                                                )}
                                                <div className="domain-chips">
                                                    {categories.map(category => (
                                                        <span key={category.id} className="domain-chip domain-chip--sm">
                                                            {category.name} · {category.kind}
                                                            <button
                                                                type="button"
                                                                className="domain-chip-x"
                                                                onClick={() => confirmDelete(`Delete ${category.name}?`, () => deleteFinanceCategory(category.id!))}
                                                                aria-label={`Delete ${category.name}`}
                                                            >
                                                                <X size={11} />
                                                            </button>
                                                        </span>
                                                    ))}
                                                </div>
                                                {categoriesOpen && (
                                                    <div className="money-category-form">
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                value={categoryName}
                                                                onChange={event => setCategoryName(event.target.value)}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">New category</label>
                                                        </div>
                                                        {field('Kind', (
                                                            <select
                                                                className="form-control"
                                                                value={categoryKind}
                                                                onChange={event => setCategoryKind(event.target.value as CategoryKind)}
                                                            >
                                                                <option value="expense">Expense</option>
                                                                <option value="income">Income</option>
                                                            </select>
                                                        ))}
                                                        <button
                                                            type="button"
                                                            className="btn-secondary"
                                                            onClick={() => void submitCategory()}
                                                            disabled={busy || !categoryName.trim()}
                                                        >
                                                            Add
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </>
                                )}

                                {tab === 'budgets' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">New budget</h3>
                                        </div>
                                        <div className="card-body">
                                            {field('Category', (
                                                <select
                                                    className="form-control"
                                                    value={budgetDraft.category_id}
                                                    onChange={event => setBudgetDraft({ ...budgetDraft, category_id: event.target.value })}
                                                >
                                                    <option value="">Category…</option>
                                                    {categories
                                                        .filter(category => category.kind === 'expense')
                                                        .map(category => (
                                                            <option key={category.id} value={category.id}>{category.name}</option>
                                                        ))}
                                                </select>
                                            ), true)}
                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        inputMode="decimal"
                                                        value={budgetDraft.amount}
                                                        onChange={event => setBudgetDraft({ ...budgetDraft, amount: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Amount</label>
                                                </div>
                                                {field('Period', (
                                                    <select
                                                        className="form-control"
                                                        value={budgetDraft.period}
                                                        onChange={event => setBudgetDraft({ ...budgetDraft, period: event.target.value as BudgetPeriod })}
                                                    >
                                                        <option value="month">Month</option>
                                                        <option value="week">Week</option>
                                                    </select>
                                                ))}
                                            </div>
                                            <div className="domain-actions">
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void submitBudget()}
                                                    disabled={busy}
                                                >
                                                    Set budget
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {tab === 'recurring' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">New recurring rule</h3>
                                        </div>
                                        <div className="card-body">
                                            <div className="scored-input-wrap">
                                                <input
                                                    className="scored-input"
                                                    value={recurringDraft.name}
                                                    onChange={event => setRecurringDraft({ ...recurringDraft, name: event.target.value })}
                                                    placeholder=" "
                                                />
                                                <label className="scored-input-label">Name</label>
                                            </div>
                                            {field('Account', (
                                                <select
                                                    className="form-control"
                                                    value={recurringDraft.account_id}
                                                    onChange={event => setRecurringDraft({ ...recurringDraft, account_id: event.target.value })}
                                                >
                                                    <option value="">Choose…</option>
                                                    {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                                                </select>
                                            ), true)}
                                            {field('Category', (
                                                <select
                                                    className="form-control"
                                                    value={recurringDraft.category_id}
                                                    onChange={event => setRecurringDraft({ ...recurringDraft, category_id: event.target.value })}
                                                >
                                                    <option value="">Uncategorised</option>
                                                    {categories
                                                        .filter(category => category.kind === recurringDraft.kind)
                                                        .map(category => (
                                                            <option key={category.id} value={category.id}>{category.name}</option>
                                                        ))}
                                                </select>
                                            ), true)}
                                            <div className="grid grid-cols-2 gap-4">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        inputMode="decimal"
                                                        value={recurringDraft.amount}
                                                        onChange={event => setRecurringDraft({ ...recurringDraft, amount: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Amount</label>
                                                </div>
                                                {field('Kind', (
                                                    <select
                                                        className="form-control"
                                                        value={recurringDraft.kind}
                                                        onChange={event => setRecurringDraft({
                                                            ...recurringDraft,
                                                            kind: event.target.value as 'income' | 'expense',
                                                        })}
                                                    >
                                                        <option value="expense">Expense</option>
                                                        <option value="income">Income</option>
                                                    </select>
                                                ))}
                                            </div>
                                            <div className="grid grid-cols-2 gap-4">
                                                {field('Frequency', (
                                                    <select
                                                        className="form-control"
                                                        value={recurringDraft.frequency}
                                                        onChange={event => setRecurringDraft({
                                                            ...recurringDraft,
                                                            frequency: event.target.value as RecurringFrequency,
                                                        })}
                                                    >
                                                        {['daily', 'weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'].map(value => (
                                                            <option key={value} value={value}>{value}</option>
                                                        ))}
                                                    </select>
                                                ))}
                                                {field('Next due', (
                                                    <input
                                                        type="date"
                                                        className="form-control"
                                                        value={recurringDraft.next_due_on}
                                                        onChange={event => setRecurringDraft({ ...recurringDraft, next_due_on: event.target.value })}
                                                    />
                                                ))}
                                            </div>
                                            <div className="domain-actions">
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void submitRecurring()}
                                                    disabled={busy || !recurringDraft.name.trim() || !recurringDraft.account_id}
                                                >
                                                    Save rule
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {tab === 'investments' && (
                                    <div className="card puzzle-card">
                                        <div className="card-header">
                                            <h3 className="card-title">Holding</h3>
                                            <div className="flex gap-1" style={{ marginLeft: 'auto' }}>
                                                <button
                                                    type="button"
                                                    className="btn-secondary"
                                                    disabled={busy}
                                                    onClick={() => void run(async () => { await refreshInvestmentPrices(); })}
                                                >
                                                    <RefreshCw size={14} /> Refresh
                                                </button>
                                                <button
                                                    type="button"
                                                    className={`book-action-btn${holdingOpen ? ' book-action-btn--on' : ''}`}
                                                    onClick={() => setHoldingOpen(open => !open)}
                                                    data-tip={holdingOpen ? 'Hide form' : 'Show form'}
                                                    aria-label={holdingOpen ? 'Hide form' : 'Show form'}
                                                >
                                                    {holdingOpen ? <X size={14} /> : <Plus size={14} />}
                                                </button>
                                            </div>
                                        </div>
                                        {holdingOpen ? (
                                            <div className="card-body">
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={holdingDraft.symbol}
                                                        onChange={event => setHoldingDraft({ ...holdingDraft, symbol: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Symbol <span className="scored-input-goal-inline">e.g. VUAA.MI</span></label>
                                                </div>
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={holdingDraft.name ?? ''}
                                                        onChange={event => setHoldingDraft({ ...holdingDraft, name: event.target.value })}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">Name</label>
                                                </div>
                                                <div className="grid grid-cols-2 gap-4">
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            value={holdingDraft.exchange ?? ''}
                                                            onChange={event => setHoldingDraft({ ...holdingDraft, exchange: event.target.value })}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Exchange</label>
                                                    </div>
                                                    {field('Currency', (
                                                        <select
                                                            className="form-control"
                                                            value={holdingDraft.currency}
                                                            onChange={event => setHoldingDraft({ ...holdingDraft, currency: event.target.value })}
                                                        >
                                                            {CURRENCIES.map(code => <option key={code} value={code}>{code}</option>)}
                                                        </select>
                                                    ))}
                                                </div>
                                                <div className="grid grid-cols-2 gap-4">
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            inputMode="decimal"
                                                            value={holdingQtyText}
                                                            onChange={event => setHoldingQtyText(event.target.value)}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Quantity <span className="scored-input-goal-inline">shares/units (up to 8 decimals)</span></label>
                                                    </div>
                                                    <div className="scored-input-wrap">
                                                        <input
                                                            className="scored-input"
                                                            inputMode="decimal"
                                                            value={holdingDraft.avg_cost ?? ''}
                                                            onChange={event => setHoldingDraft({
                                                                ...holdingDraft,
                                                                avg_cost: event.target.value ? Number(event.target.value) : null,
                                                            })}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Average cost <span className="scored-input-goal-inline">per unit</span></label>
                                                    </div>
                                                </div>
                                                {field('Price source', (
                                                    <select
                                                        className="form-control"
                                                        value={holdingDraft.price_source}
                                                        onChange={event => setHoldingDraft({
                                                            ...holdingDraft,
                                                            price_source: event.target.value as 'auto' | 'manual',
                                                        })}
                                                    >
                                                        <option value="auto">Automatic</option>
                                                        <option value="manual">Manual</option>
                                                    </select>
                                                ), true)}
                                                {holdingDraft.price_source === 'manual' && (
                                                    <div className="grid grid-cols-2 gap-4">
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                inputMode="decimal"
                                                                value={holdingDraft.manual_price ?? ''}
                                                                onChange={event => setHoldingDraft({
                                                                    ...holdingDraft,
                                                                    manual_price: event.target.value ? Number(event.target.value) : null,
                                                                })}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">Manual price</label>
                                                        </div>
                                                        {field('Quoted on', (
                                                            <input
                                                                type="date"
                                                                className="form-control"
                                                                value={holdingDraft.manual_price_on ?? ''}
                                                                onChange={event => setHoldingDraft({
                                                                    ...holdingDraft,
                                                                    manual_price_on: event.target.value || null,
                                                                })}
                                                            />
                                                        ))}
                                                    </div>
                                                )}
                                                <div className="domain-actions">
                                                    <button type="button" className="btn-secondary" onClick={() => { setHoldingDraft(blankHolding()); setHoldingQtyText('0'); }}>
                                                        Clear
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-primary"
                                                        onClick={() => void submitHolding()}
                                                        disabled={busy || !holdingDraft.symbol.trim()}
                                                    >
                                                        Save holding
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="card-body">
                                                <p className="domain-hint">
                                                    Add what you own. <strong>Symbol</strong> = ticker (e.g. <code>VUAA.MI</code>, <code>AAPL</code>). <strong>Quantity</strong> = how many shares/units you have. <strong>Average cost</strong> = what you paid per unit (optional, for gain/loss). Use <strong>Automatic</strong> price + Refresh to fetch prices (needs the Edge Function deployed/scheduled). Use <strong>Manual</strong> if you want to enter the price yourself.
                                                </p>
                                                <button type="button" className="btn-primary" onClick={() => setHoldingOpen(true)}>
                                                    <Plus size={14} /> New holding
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </>
    );
};

export default MoneyPage;
