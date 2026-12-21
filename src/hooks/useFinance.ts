import { useQuery } from '@tanstack/react-query';
import {
    getFinanceAccounts,
    getFinanceBudgets,
    getFinanceCategories,
    getFinanceRecurring,
    getFinanceTransactions,
    getInvestmentHoldings,
    getInvestmentPrices,
} from '../services/financeService';
import { queryKeys } from '../utils/queryKeys';

/**
 * Every finance query in one hook, because a balance means nothing without the
 * transactions that produce it and every tab of the page needs both. Splitting
 * them into separate hooks would only make each tab fetch its own copy.
 */
export const useFinance = () => {
    const accounts = useQuery({ queryKey: queryKeys.financeAccounts, queryFn: getFinanceAccounts, staleTime: 30_000 });
    const categories = useQuery({ queryKey: queryKeys.financeCategories, queryFn: getFinanceCategories, staleTime: 60_000 });
    const transactions = useQuery({ queryKey: queryKeys.financeTransactions, queryFn: getFinanceTransactions, staleTime: 15_000 });
    const budgets = useQuery({ queryKey: queryKeys.financeBudgets, queryFn: getFinanceBudgets, staleTime: 60_000 });
    const recurring = useQuery({ queryKey: queryKeys.financeRecurring, queryFn: getFinanceRecurring, staleTime: 60_000 });
    const holdings = useQuery({ queryKey: queryKeys.investmentHoldings, queryFn: getInvestmentHoldings, staleTime: 60_000 });
    const prices = useQuery({ queryKey: queryKeys.investmentPrices, queryFn: getInvestmentPrices, staleTime: 60_000 });

    return {
        accounts: accounts.data ?? [],
        categories: categories.data ?? [],
        transactions: transactions.data ?? [],
        budgets: budgets.data ?? [],
        recurring: recurring.data ?? [],
        holdings: holdings.data ?? [],
        prices: prices.data ?? [],
        isLoading: accounts.isLoading || transactions.isLoading,
    };
};
