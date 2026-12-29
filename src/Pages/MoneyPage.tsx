import React, { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
    ArrowDownLeft, ArrowUpRight, Landmark, PiggyBank, RefreshCw, Trash2, TrendingUp, X,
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
import { useNotice } from '../Components/Feedback/useNotice';
import { INVESTMENT_PRESETS, presetForSymbol } from '../data/investmentCatalog';
import type { InvestmentPreset } from '../data/investmentCatalog';
import { autoRefreshInvestmentPrices, isPriceStale, searchInvestmentSymbols } from '../services/investmentPriceService';
import type { SymbolSearchResult } from '../services/investmentPriceService';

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
    const { notify } = useNotice();
    const { settings } = useUserSettings();
    const { accounts, categories, transactions, budgets, recurring, holdings, prices } = useFinance();
    const currency = settings?.display_currency ?? 'EUR';
    const [tab, setTab] = useState<MoneyTab>('overview');
    const lastInvestmentsRefresh = React.useRef<number>(0);
    const [busy, setBusy] = useState(false);

    const [accountDraft, setAccountDraft] = useState<FinanceAccount>({ ...blankAccount(), name: 'Cash' });
    const [accountBalanceText, setAccountBalanceText] = useState('0');
    const [editingAccountId, setEditingAccountId] = useState<string | null>(null);

    const [txnDraft, setTxnDraft] = useState<FinanceTransaction>(blankTransaction(''));
    const [categoryName, setCategoryName] = useState('');
    const [categoryKind, setCategoryKind] = useState<CategoryKind>('expense');
    const [budgetDraft, setBudgetDraft] = useState({ category_id: '', amount: '', period: 'month' as BudgetPeriod });

    const [recurringDraft, setRecurringDraft] = useState({
        name: '', account_id: '', category_id: '', amount: '', kind: 'expense' as 'income' | 'expense',
        frequency: 'monthly' as RecurringFrequency, interval_count: 1, next_due_on: today,
    });

    const [holdingDraft, setHoldingDraft] = useState<InvestmentHolding>(blankHolding());
    const [holdingQtyText, setHoldingQtyText] = useState('0');
    const [holdingAvgCostText, setHoldingAvgCostText] = useState('');
    const [holdingManualPriceText, setHoldingManualPriceText] = useState('');
    const [buyHoldingId, setBuyHoldingId] = useState('');
    const [buyUnitsText, setBuyUnitsText] = useState('');
    const [buyAmountText, setBuyAmountText] = useState('');
    const [buyPriceText, setBuyPriceText] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [searchResults, setSearchResults] = useState<SymbolSearchResult[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);

    const activeAccounts = useMemo(() => accounts.filter(account => !account.is_archived), [accounts]);
    const defaultAccountId = activeAccounts[0]?.id ?? '';
    const net = useMemo(() => netWorth(accounts, transactions), [accounts, transactions]);
    const monthTotals = useMemo(() => periodTotals(transactions, thisMonth.from, thisMonth.to), [transactions]);
    const spendByCategory = useMemo(() => categorySpend(transactions, thisMonth.from, thisMonth.to), [transactions]);
    const holdingsValue = useMemo(
        () => holdings.reduce((sum, holding) => {
            const value = holdingValue(holding, latestPriceFor(prices, holding.symbol));
            return sum + (value ?? 0);
        }, 0),
        [holdings, prices],
    );
    const holdingsCost = useMemo(
        () => holdings.reduce((sum, holding) => sum + holdingCost(holding), 0),
        [holdings],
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

    // Daily automatic price refresh on app open/focus. The scheduled workflow
    // normally updates prices first; this covers missed runs and first setup.
    useEffect(() => {
        let active = true;
        const check = async () => {
            const outcome = await autoRefreshInvestmentPrices();
            if (!active) return;
            if (outcome.updated > 0) await refresh();
            if (outcome.error) notify('error', `Auto price refresh failed: ${outcome.error}`);
        };
        void check();
        const onVisible = () => { if (document.visibilityState === 'visible') void check(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { active = false; document.removeEventListener('visibilitychange', onVisible); };
        // `refresh` only invalidates queries and is stable in practice; run once on mount.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [notify]);

    const applyPreset = (preset: InvestmentPreset) => {
        setHoldingDraft({
            ...holdingDraft,
            symbol: preset.symbol,
            name: preset.name,
            exchange: preset.exchange,
            currency: preset.currency,
            price_source: 'auto',
        });
        setSearchResults([]);
        setSearchQuery('');
        setSearchError(null);
    };

    const runSymbolSearch = async (query: string) => {
        setSearchQuery(query);
        if (query.trim().length < 2) {
            setSearchResults([]);
            setSearchError(null);
            return;
        }
        setSearching(true);
        setSearchError(null);
        try {
            setSearchResults(await searchInvestmentSymbols(query));
        } catch (err) {
            setSearchResults([]);
            setSearchError(err instanceof Error ? err.message : 'Symbol search failed.');
        } finally {
            setSearching(false);
        }
    };

    const refreshInvestmentsIfStale = async () => {
        const now = Date.now();
        const COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes
        if (now - lastInvestmentsRefresh.current > COOLDOWN_MS) {
            await runPriceRefresh();
            lastInvestmentsRefresh.current = now;
        }
    };

    const runPriceRefresh = async () => {
        await run(async () => {
            const updated = await refreshInvestmentPrices();
            notify('info', updated > 0 ? `Updated ${updated} price${updated === 1 ? '' : 's'}.` : 'Prices are up to date.');
        });
    };

    const formatInputNumber = (value: number): string => {
        if (!Number.isFinite(value)) return '';
        const fixed = value.toFixed(8);
        return fixed.replace(/\.?0+$/, '');
    };

    const clearBuyFields = () => {
        setBuyUnitsText('');
        setBuyAmountText('');
        setBuyPriceText('');
    };

    const selectBuyHolding = (id: string) => {
        setBuyHoldingId(id);
        const target = holdings.find(holding => holding.id === id);
        const knownPrice = target
            ? (target.price_source === 'manual'
                ? target.manual_price
                : latestPriceFor(prices, target.symbol)?.close)
            : null;
        setBuyPriceText(knownPrice != null && Number.isFinite(knownPrice) ? formatInputNumber(knownPrice) : '');
    };

    const submitBuy = async () => {
        const target = holdings.find(holding => holding.id === buyHoldingId);
        const knownPrice = target
            ? (target.price_source === 'manual'
                ? target.manual_price
                : latestPriceFor(prices, target.symbol)?.close)
            : null;
        const price = buyPriceText.trim() === ''
            ? (knownPrice != null ? Number(knownPrice) : NaN)
            : Number(buyPriceText.replace(',', '.'));
        const unitsInput = Number(buyUnitsText.replace(',', '.'));
        const amountInput = Number(buyAmountText.replace(',', '.'));

        if (!Number.isFinite(price) || price <= 0) {
            notify('error', 'Enter a buy price per unit.');
            return;
        }

        let buyUnits = 0;
        if (Number.isFinite(unitsInput) && unitsInput > 0) buyUnits = unitsInput;
        else if (Number.isFinite(amountInput) && amountInput > 0) buyUnits = amountInput / price;

        if (!Number.isFinite(buyUnits) || buyUnits <= 0) {
            notify('error', 'Enter units bought or amount spent.');
            return;
        }

        if (!target) {
            // New investment: apply the combined totals to the holding form above.
            const qty = Number(holdingQtyText.replace(',', '.'));
            const avg = Number(holdingAvgCostText.replace(',', '.'));
            const currentQty = Number.isFinite(qty) && qty > 0 ? qty : 0;
            const currentAvg = Number.isFinite(avg) && avg > 0 ? avg : 0;
            if (currentQty > 0 && currentAvg <= 0) {
                notify('error', 'Enter the current average cost first, or the new average cannot be calculated.');
                return;
            }

            const totalUnits = currentQty + buyUnits;
            const totalCost = (currentQty * currentAvg) + (buyUnits * price);
            const nextAvg = totalUnits > 0 ? totalCost / totalUnits : 0;

            setHoldingQtyText(formatInputNumber(totalUnits));
            setHoldingAvgCostText(formatInputNumber(nextAvg));
            clearBuyFields();
            notify('info', `Added ${formatInputNumber(buyUnits)} units to the form. New total: ${formatInputNumber(totalUnits)} @ ${formatInputNumber(nextAvg)} per unit. Click Save to create the holding.`);
            return;
        }

        const currentQty = Number(target.quantity) > 0 ? Number(target.quantity) : 0;
        const currentAvg = target.avg_cost != null ? Number(target.avg_cost) : 0;
        if (currentQty > 0 && !(currentAvg > 0)) {
            notify('error', `${target.symbol} has no average cost yet. Enter its average cost on the holding first.`);
            return;
        }

        const totalUnits = currentQty + buyUnits;
        const totalCost = (currentQty * currentAvg) + (buyUnits * price);
        const nextAvg = totalUnits > 0 ? totalCost / totalUnits : 0;

        await run(() => saveInvestmentHolding({ ...target, quantity: totalUnits, avg_cost: nextAvg }));
        clearBuyFields();
        notify('info', `Added ${formatInputNumber(buyUnits)} ${target.symbol} units at ${formatInputNumber(price)}. Now ${formatInputNumber(totalUnits)} @ ${formatInputNumber(nextAvg)} per unit.`);
    };

    const submitAccount = async () => {
        if (!accountDraft.name.trim() || busy) return;
        const opening_balance = Number(accountBalanceText.replace(',', '.'));
        await run(() => saveFinanceAccount({
            ...accountDraft,
            id: editingAccountId ?? accountDraft.id,
            opening_balance: Number.isFinite(opening_balance) ? opening_balance : 0,
        }));
        setAccountDraft({ ...blankAccount(), name: 'Cash' });
        setAccountBalanceText('0');
        setEditingAccountId(null);
    };

    const submitTransaction = async () => {
        if (!txnDraft || busy) return;
        const amount = Number(txnDraft.amount);
        if (!(amount > 0) || !(txnDraft.account_id || defaultAccountId)) return;
        const isTransfer = txnDraft.kind === 'transfer';
        await run(() => saveFinanceTransaction({
            ...txnDraft,
            account_id: txnDraft.account_id || defaultAccountId,
            amount,
            category_id: isTransfer ? null : txnDraft.category_id || null,
            transfer_account_id: isTransfer ? txnDraft.transfer_account_id || null : null,
        }));
        setTxnDraft(blankTransaction(defaultAccountId));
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

    const resetHolding = () => {
        setHoldingDraft(blankHolding());
        setHoldingQtyText('0');
        setHoldingAvgCostText('');
        setHoldingManualPriceText('');
        setBuyUnitsText('');
        setBuyAmountText('');
        setBuyPriceText('');
    };

    const submitHolding = async () => {
        if (!holdingDraft.symbol.trim() || busy) return;
        const quantity = Number(holdingQtyText.replace(',', '.'));
        const avgCost = holdingAvgCostText.trim() === '' ? null : Number(holdingAvgCostText.replace(',', '.'));
        const manualPrice = holdingManualPriceText.trim() === '' ? null : Number(holdingManualPriceText.replace(',', '.'));
        await run(() => saveInvestmentHolding({
            ...holdingDraft,
            symbol: holdingDraft.symbol.trim().toUpperCase(),
            quantity: Number.isFinite(quantity) ? quantity : 0,
            avg_cost: avgCost != null && Number.isFinite(avgCost) ? avgCost : null,
            manual_price: manualPrice != null && Number.isFinite(manualPrice) ? manualPrice : null,
        }));
        resetHolding();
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
        <label className={`scored-input-wrap${wide ? ' scored-input-wrap--wide' : ''}`}>
            {control}
            <span className="scored-input-label">{label}</span>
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

                        <div className="daily-log-form domain-form-ui">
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
                                                onClick={() => {
                                                    setTab(id);
                                                    if (id === 'investments') {
                                                        void refreshInvestmentsIfStale();
                                                    }
                                                }}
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
                                                                <li key={account.id} className={`money-account-row${editingAccountId === account.id ? ' money-account-row--active' : ''}`}>
                                                                    <button
                                                                        type="button"
                                                                        className="money-account-main money-account-main--button"
                                                                        onClick={() => {
                                                                            setEditingAccountId(account.id ?? null);
                                                                            setAccountDraft({ ...account });
                                                                            setAccountBalanceText(String(account.opening_balance ?? 0));
                                                                        }}
                                                                        title="Edit account"
                                                                    >
                                                                        <span className="money-account-name">{account.name}</span>
                                                                        <span className="money-account-kind">
                                                                            {kindLabel(account.kind)}
                                                                            {account.institution ? ` · ${account.institution}` : ''}
                                                                        </span>
                                                                    </button>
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
                                                            void refreshInvestmentsIfStale();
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
                                                            {holdingsCost > 0 ? (
                                                                <>
                                                                    cost {money(holdingsCost, currency)}{' '}
                                                                    <span className={holdingsValue - holdingsCost >= 0 ? 'money-gain' : 'money-loss'}>
                                                                        {holdingsValue - holdingsCost >= 0 ? '+' : ''}
                                                                        {money(holdingsValue - holdingsCost, currency)}
                                                                    </span>
                                                                </>
                                                            ) : 'no cost basis entered'}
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
                                    <div className="daily-log-puzzle money-investments-puzzle">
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
                                                                const gain = value != null && cost > 0 ? value - cost : null;
                                                                const stale = holding.price_source === 'auto' && isPriceStale(price);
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
                                                                                    : price?.close ?? 'no price yet'}{' '}
                                                                                {price?.close != null || holding.manual_price != null ? holding.currency : ''}
                                                                            </span>
                                                                            <span className="money-holding-value">
                                                                                {value != null ? money(value, holding.currency) : '—'}
                                                                                {stale ? ' (stale)' : ''}
                                                                            </span>
                                                                            {gain != null && (
                                                                                <span className={gain >= 0 ? 'money-gain' : 'money-loss'}>
                                                                                    {gain >= 0 ? '+' : ''}{money(gain, holding.currency)}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        <button
                                                                            type="button"
                                                                            className="btn-secondary"
                                                                            onClick={() => selectBuyHolding(holding.id ?? '')}
                                                                            title={`Add a buy for ${holding.symbol}`}
                                                                        >
                                                                            Buy
                                                                        </button>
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
                                            <h3 className="card-title">{editingAccountId ? 'Edit account' : 'Add account'}</h3>
                                            {editingAccountId && (
                                                <button
                                                    type="button"
                                                    className="btn-secondary"
                                                    style={{ marginLeft: 'auto' }}
                                                    onClick={() => { setEditingAccountId(null); setAccountDraft({ ...blankAccount(), name: 'Cash' }); setAccountBalanceText('0'); }}
                                                >
                                                    Cancel edit
                                                </button>
                                            )}
                                        </div>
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
                                                        className="scored-input"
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
                                                        className="scored-input"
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
                                            <p className="domain-hint">Manual accounts only. Click an account on the left to edit it.</p>
                                            <div className="domain-actions">
                                                <button type="button" className="btn-secondary" onClick={() => { setEditingAccountId(null); setAccountDraft({ ...blankAccount(), name: 'Cash' }); setAccountBalanceText('0'); }}>
                                                    Clear
                                                </button>
                                                <button
                                                    type="button"
                                                    className="btn-primary"
                                                    onClick={() => void submitAccount()}
                                                    disabled={busy || !accountDraft.name.trim()}
                                                >
                                                    {editingAccountId ? 'Save changes' : 'Save account'}
                                                </button>
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {tab === 'transactions' && (
                                    <>
                                        <div className="card puzzle-card">
                                            <div className="card-header">
                                                <h3 className="card-title">{txnDraft?.id ? 'Edit transaction' : 'New transaction'}</h3>
                                            </div>
                                            <div className="card-body">
                                                <>
                                                        <div className="grid grid-cols-2 gap-4">
                                                            {field('Kind', (
                                                                <select
                                                                    className="scored-input"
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
                                                                    className="scored-input"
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
                                                                className="scored-input"
                                                                value={txnDraft.account_id || defaultAccountId}
                                                                onChange={event => setTxnDraft({ ...txnDraft, account_id: event.target.value })}
                                                            >
                                                                <option value="">Choose…</option>
                                                                {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                                                            </select>
                                                        ), true)}
                                                        {txnDraft.kind === 'transfer'
                                                            ? field('To', (
                                                                <select
                                                                    className="scored-input"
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
                                                                    className="scored-input"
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
                                                            <button type="button" className="btn-secondary" onClick={() => setTxnDraft(blankTransaction(defaultAccountId))}>
                                                                Cancel
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className="btn-primary"
                                                                onClick={() => void submitTransaction()}
                                                                disabled={busy || !(txnDraft.amount > 0) || !(txnDraft.account_id || defaultAccountId)}
                                                            >
                                                                Save
                                                            </button>
                                                        </div>
                                                </>
                                            </div>
                                        </div>

                                        <div className="card puzzle-card">
                                            <div className="card-header">
                                                <h3 className="card-title">Categories</h3>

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
                                                                className="scored-input"
                                                                value={categoryKind}
                                                                onChange={event => setCategoryKind(event.target.value as CategoryKind)}
                                                            >
                                                                <option value="expense">Expense</option>
                                                                <option value="income">Income</option>
                                                            </select>
                                                        ))}
                                                        <button
                                                            type="button"
                                                            className="btn-primary"
                                                            onClick={() => void submitCategory()}
                                                            disabled={busy || !categoryName.trim()}
                                                        >
                                                            Add
                                                        </button>
                                                    </div>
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
                                                    className="scored-input"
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
                                                        className="scored-input"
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
                                                    className="scored-input"
                                                    value={recurringDraft.account_id}
                                                    onChange={event => setRecurringDraft({ ...recurringDraft, account_id: event.target.value })}
                                                >
                                                    <option value="">Choose…</option>
                                                    {accounts.map(account => <option key={account.id} value={account.id}>{account.name}</option>)}
                                                </select>
                                            ), true)}
                                            {field('Category', (
                                                <select
                                                    className="scored-input"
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
                                                        className="scored-input"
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
                                                        className="scored-input"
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
                                                        className="scored-input"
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
                                                    title="Fetch latest closes for all auto-priced holdings now"
                                                    onClick={() => void runPriceRefresh()}
                                                >
                                                    <RefreshCw size={14} /> Refresh prices
                                                </button>
                                            </div>
                                        </div>
                                            <div className="card-body">
                                                {field('Choose an index or ETF', (
                                                    <select
                                                        className="scored-input"
                                                        value={presetForSymbol(holdingDraft.symbol)?.symbol ?? ''}
                                                        onChange={event => {
                                                            const preset = INVESTMENT_PRESETS.find(p => p.symbol === event.target.value);
                                                            if (preset) applyPreset(preset);
                                                        }}
                                                    >
                                                        <option value="">Custom / search below…</option>
                                                        {INVESTMENT_PRESETS.map(preset => (
                                                            <option key={preset.symbol} value={preset.symbol}>
                                                                {preset.name} ({preset.symbol})
                                                            </option>
                                                        ))}
                                                    </select>
                                                ), true)}
                                                <div className="scored-input-wrap">
                                                    <input
                                                        className="scored-input"
                                                        value={searchQuery}
                                                        onChange={event => { void runSymbolSearch(event.target.value); }}
                                                        placeholder=" "
                                                    />
                                                    <label className="scored-input-label">
                                                        Live symbol search <span className="scored-input-goal-inline">name or ticker</span>
                                                    </label>
                                                </div>
                                                {searching && <p className="domain-hint">Searching…</p>}
                                                {searchError && <p className="domain-hint" style={{ color: 'var(--color-danger, #ff5555)' }}>{searchError}</p>}
                                                {searchResults.length > 0 && (
                                                    <div className="money-search-results" style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem', margin: '0.5rem 0' }}>
                                                        {searchResults.map(result => (
                                                            <button
                                                                key={result.symbol}
                                                                type="button"
                                                                className="btn-secondary"
                                                                style={{ textAlign: 'left' }}
                                                                onClick={() => {
                                                                    setHoldingDraft({
                                                                        ...holdingDraft,
                                                                        symbol: result.symbol,
                                                                        name: result.name,
                                                                        exchange: result.exchange,
                                                                        price_source: 'auto',
                                                                    });
                                                                    setSearchResults([]);
                                                                    setSearchQuery('');
                                                                }}
                                                            >
                                                                {result.symbol} — {result.name} ({result.exchange})
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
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
                                                            className="scored-input"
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
                                                            value={holdingAvgCostText}
                                                            onChange={event => setHoldingAvgCostText(event.target.value)}
                                                            placeholder=" "
                                                        />
                                                        <label className="scored-input-label">Average cost <span className="scored-input-goal-inline">per unit</span></label>
                                                    </div>
                                                </div>
                                                {field('Price source', (
                                                    <select
                                                        className="scored-input"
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
                                                                value={holdingManualPriceText}
                                                                onChange={event => setHoldingManualPriceText(event.target.value)}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">Manual price</label>
                                                        </div>
                                                        {field('Quoted on', (
                                                            <input
                                                                type="date"
                                                                className="scored-input"
                                                                value={holdingDraft.manual_price_on ?? ''}
                                                                onChange={event => setHoldingDraft({
                                                                    ...holdingDraft,
                                                                    manual_price_on: event.target.value || null,
                                                                })}
                                                            />
                                                        ))}
                                                    </div>
                                                )}

                                                <div className="money-inline-form mt-4">
                                                    <p className="domain-hint" style={{ marginBottom: '0.75rem' }}>
                                                        Select an investment (or click Buy on the left). Leave Buy price blank to use its latest known price, or change it to the price you actually paid. Then enter amount spent (or units bought); quantity and average cost update automatically.
                                                    </p>
                                                    {field('Investment to buy', (
                                                        <select
                                                            className="scored-input"
                                                            value={buyHoldingId}
                                                            onChange={event => selectBuyHolding(event.target.value)}
                                                        >
                                                            <option value="">New investment (fields above)</option>
                                                            {holdings.map(holding => (
                                                                <option key={holding.id} value={holding.id}>
                                                                    {holding.symbol}{holding.name ? ` — ${holding.name}` : ''}
                                                                </option>
                                                            ))}
                                                        </select>
                                                    ), true)}
                                                    {buyHoldingId && (() => {
                                                        const target = holdings.find(holding => holding.id === buyHoldingId);
                                                        return target ? (
                                                            <p className="domain-hint" style={{ marginTop: '0.35rem' }}>
                                                                Current: {target.quantity} {target.symbol} @ {target.avg_cost ?? 'no average cost'} per unit
                                                            </p>
                                                        ) : null;
                                                    })()}
                                                    <div className="grid grid-cols-3 gap-4">
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                inputMode="decimal"
                                                                value={buyPriceText}
                                                                onChange={event => setBuyPriceText(event.target.value)}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">Buy price <span className="scored-input-goal-inline">per unit</span></label>
                                                        </div>
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                inputMode="decimal"
                                                                value={buyUnitsText}
                                                                onChange={event => setBuyUnitsText(event.target.value)}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">Units bought <span className="scored-input-goal-inline">optional</span></label>
                                                        </div>
                                                        <div className="scored-input-wrap">
                                                            <input
                                                                className="scored-input"
                                                                inputMode="decimal"
                                                                value={buyAmountText}
                                                                onChange={event => setBuyAmountText(event.target.value)}
                                                                placeholder=" "
                                                            />
                                                            <label className="scored-input-label">Amount spent <span className="scored-input-goal-inline">optional</span></label>
                                                        </div>
                                                    </div>
                                                    <div className="domain-actions">
                                                        <button type="button" className="btn-secondary" onClick={clearBuyFields}>
                                                            Clear buy
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn-primary"
                                                            onClick={() => void submitBuy()}
                                                            disabled={busy || (!buyHoldingId && !holdingDraft.symbol.trim())}
                                                        >
                                                            {buyHoldingId ? 'Save buy' : 'Add buy to form'}
                                                        </button>
                                                    </div>
                                                </div>

                                                <div className="domain-actions">
                                                    <button type="button" className="btn-secondary" onClick={resetHolding}>
                                                        Clear
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className="btn-primary"
                                                        onClick={() => void submitHolding()}
                                                        disabled={busy || !holdingDraft.symbol.trim()}
                                                    >
                                                        Save
                                                    </button>
                                                </div>
                                            </div>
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
