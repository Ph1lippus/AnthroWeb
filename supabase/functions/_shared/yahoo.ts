/** Shared Yahoo Finance fetch helpers for the investment Edge Functions. */

export const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-cron-secret',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};

const USER_AGENT = 'Mozilla/5.0 (compatible; AnthroWeb/1.0; +https://anthroweb.app)';

export interface YahooQuote {
    symbol: string;
    name: string;
    exchange: string;
    quoteType: string;
}

export interface DailyClose {
    symbol: string;
    price_date: string;
    close: number;
    currency: string;
}

/** Yahoo has not published a finalized regular-session close for this symbol yet. */
export class MarketNotClosedError extends Error {
    constructor(symbol: string) {
        super(`Regular session has not closed yet for ${symbol}`);
        this.name = 'MarketNotClosedError';
    }
}

/** Search symbols by company/index name or ticker. */
export const searchSymbols = async (query: string): Promise<YahooQuote[]> => {
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(query)}&quotesCount=15&newsCount=0`;
    const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Search provider returned ${response.status}`);
    const body = await response.json() as {
        quotes?: Array<{
            symbol?: string;
            longname?: string;
            shortname?: string;
            exchDisp?: string;
            exchange?: string;
            quoteType?: string;
        }>;
    };
    return (body.quotes ?? [])
        .filter(q => q.symbol && ['ETF', 'EQUITY', 'INDEX'].includes(q.quoteType ?? ''))
        .map(q => ({
            symbol: q.symbol!,
            name: q.longname || q.shortname || q.symbol!,
            exchange: q.exchDisp || q.exchange || '',
            quoteType: q.quoteType!,
        }));
};

/** Normalize quote currency codes to ISO-4217 uppercase 3-letter codes. */
const normalizeQuote = (close: number, rawCurrency: string | undefined, fallbackCurrency: string) => {
    const currency = (rawCurrency || fallbackCurrency || 'EUR').trim();
    if (currency === 'GBp' || currency === 'GBX') {
        return { close: Number((close / 100).toFixed(4)), currency: 'GBP' };
    }
    if (currency === 'ILA' || currency === 'ILx') {
        return { close: Number((close / 100).toFixed(4)), currency: 'ILS' };
    }
    if (currency === 'ZAc') {
        return { close: Number((close / 100).toFixed(4)), currency: 'ZAR' };
    }
    const upper = currency.toUpperCase();
    return {
        close: Number(close.toFixed(4)),
        currency: /^[A-Z]{3}$/.test(upper) ? upper : fallbackCurrency.toUpperCase(),
    };
};

/**
 * Latest finalized regular-session daily close for one Yahoo symbol, plus its
 * trading date in the exchange's local calendar.
 *
 * Yahoo's last `1d` bar is the in-progress session while an exchange is open,
 * and `fulldayPrice` can include extended-hours trades. Only accept bars no
 * newer than the last regular trade (`regularMarketTime`), and require today's
 * regular session (`currentTradingPeriod.regular.end`) to have finished before
 * accepting a bar dated today.
 */
export const fetchDailyClose = async (
    symbol: string,
    fallbackCurrency: string,
): Promise<DailyClose> => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=5d`;
    const response = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error(`Chart provider returned ${response.status}`);
    const body = await response.json() as {
        chart?: {
            result?: Array<{
                meta?: {
                    currency?: string;
                    symbol?: string;
                    gmtoffset?: number;
                    regularMarketTime?: number;
                    currentTradingPeriod?: {
                        regular?: { end?: number; gmtoffset?: number };
                    };
                };
                timestamp?: number[];
                indicators?: { quote?: Array<{ close?: Array<number | null> }> };
            }> | null;
            error?: { description?: string } | null;
        };
    };
    const result = body.chart?.result?.[0];
    if (!result || body.chart?.error) {
        throw new Error(body.chart?.error?.description ?? 'No quote found');
    }

    const meta = result.meta;
    const gmtoffset = meta?.gmtoffset ?? meta?.currentTradingPeriod?.regular?.gmtoffset ?? 0;
    const offsetMs = gmtoffset * 1000;
    const nowSec = Math.floor(Date.now() / 1000);
    const localToday = new Date(Date.now() + offsetMs).toISOString().slice(0, 10);
    const regularEnd = meta?.currentTradingPeriod?.regular?.end;
    const regularMarketTime = meta?.regularMarketTime;
    const lastRegularDate = regularMarketTime == null
        ? localToday
        : new Date(regularMarketTime * 1000 + offsetMs).toISOString().slice(0, 10);

    const timestamps = result.timestamp ?? [];
    const closes = result.indicators?.quote?.[0]?.close ?? [];
    let latest: DailyClose | null = null;
    for (let i = 0; i < closes.length; i++) {
        const close = closes[i];
        const stamp = timestamps[i];
        if (close == null || !Number.isFinite(close) || close <= 0 || stamp == null) continue;
        const price_date = new Date(stamp * 1000 + offsetMs).toISOString().slice(0, 10);
        if (price_date > lastRegularDate || price_date > localToday) continue;
        if (price_date === localToday && (regularEnd == null || regularEnd > nowSec)) continue;
        if (!latest || price_date > latest.price_date) {
            const normalized = normalizeQuote(close, meta?.currency, fallbackCurrency);
            latest = {
                symbol,
                price_date,
                close: normalized.close,
                currency: normalized.currency,
            };
        }
    }
    if (!latest) throw new MarketNotClosedError(symbol);
    return latest;
};
