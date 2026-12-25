import { supabase } from './supabaseClient';
import { getInvestmentHoldings, getInvestmentPrices, refreshInvestmentPrices } from './financeService';
import type { InvestmentPrice } from './financeService';

/** A symbol result from the live search Edge Function. */
export interface SymbolSearchResult {
    symbol: string;
    name: string;
    exchange: string;
    quoteType: string;
}

const REFRESH_KEY = 'anthroweb:investment-price-refresh-date';

export const searchInvestmentSymbols = async (query: string): Promise<SymbolSearchResult[]> => {
    const { data, error } = await supabase.functions.invoke(
        `investment-search?q=${encodeURIComponent(query.trim())}`,
        { method: 'GET' },
    );
    if (error) throw new Error(error.message || 'Symbol search is unavailable.');
    return ((data as { quotes?: SymbolSearchResult[] } | null)?.quotes ?? []).slice(0, 12);
};

export const localToday = (): string => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** A price older than 4 calendar days (weekends + holidays) is stale. */
export const isPriceStale = (price: InvestmentPrice | null, today = localToday()): boolean => {
    if (!price) return true;
    const days = Math.round(
        (new Date(`${today}T00:00:00`).getTime() - new Date(`${price.price_date}T00:00:00`).getTime()) / 86_400_000,
    );
    return days > 4;
};

/**
 * Once per day on app open/focus, ask the Edge Function to fetch today's close
 * when an auto-priced holding has no recent price. The scheduler normally wins;
 * this covers the first run before a cron is configured and a missed weekday.
 * Failures are returned to the caller as a message, never thrown into the UI.
 */
export const autoRefreshInvestmentPrices = async (): Promise<{ updated: number; error?: string }> => {
    const today = localToday();
    try {
        if (localStorage.getItem(REFRESH_KEY) === today) return { updated: 0 };
    } catch {
        // Private browsing can deny localStorage; fall through and try once.
    }

    const [holdings, prices] = await Promise.all([getInvestmentHoldings(), getInvestmentPrices()]);
    const autoSymbols = new Set(
        holdings.filter(h => h.price_source === 'auto' && !h.is_archived).map(h => h.symbol),
    );
    if (autoSymbols.size === 0) return { updated: 0 };

    const fresh = new Set(
        prices.filter(p => p.price_date >= today).map(p => p.symbol),
    );
    if ([...autoSymbols].every(symbol => fresh.has(symbol))) {
        try { localStorage.setItem(REFRESH_KEY, today); } catch { /* ignore */ }
        return { updated: 0 };
    }

    try {
        const updated = await refreshInvestmentPrices();
        try { localStorage.setItem(REFRESH_KEY, today); } catch { /* ignore */ }
        return { updated };
    } catch (err) {
        return { updated: 0, error: err instanceof Error ? err.message : 'Price refresh unavailable.' };
    }
};
