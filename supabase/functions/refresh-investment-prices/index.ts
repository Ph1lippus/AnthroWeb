/**
 * Daily close fetcher for auto-priced investment holdings.
 *
 * Called either by the signed-in app (refresh button / once per day on open) or
 * by the weekday scheduler with `x-cron-secret`. Reads distinct auto symbols,
 * fetches the latest finalized regular-session close from Yahoo Finance, and
 * inserts new rows into `investment_prices` with ON CONFLICT DO NOTHING: history
 * is append-only and a retry on the same day is a no-op. Symbols whose regular
 * session has not closed yet are reported as `pending` instead of written.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
import { CORS_HEADERS, MarketNotClosedError, fetchDailyClose } from '../_shared/yahoo.ts';

const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });

Deno.serve(async (req: Request) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

    const cronSecret = Deno.env.get('CRON_SECRET');
    const providedSecret = req.headers.get('x-cron-secret');
    const isScheduled = !!cronSecret && providedSecret === cronSecret;
    if (!isScheduled && !cronSecret && providedSecret) {
        return json({ error: 'CRON_SECRET is not configured on the Edge Function' }, 503);
    }

    let userId: string | null = null;
    if (!isScheduled) {
        const authHeader = req.headers.get('Authorization');
        const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
        if (!token) return json({ error: 'Unauthorized' }, 401);
        const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, {
            global: { headers: { Authorization: `Bearer ${token}` } },
        });
        const { data, error } = await userClient.auth.getUser(token);
        if (error || !data.user) return json({ error: 'Unauthorized' }, 401);
        userId = data.user.id;
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
    });

    let query = admin
        .from('investment_holdings')
        .select('user_id, symbol, currency')
        .eq('price_source', 'auto')
        .eq('is_archived', false);
    if (userId) query = query.eq('user_id', userId);

    const { data: holdings, error: holdingsError } = await query;
    if (holdingsError) return json({ error: holdingsError.message }, 500);

    // One fetch per distinct symbol; the same symbol may be held by several users.
    const symbols = new Map<string, string>();
    for (const holding of (holdings ?? []) as Array<{ symbol: string; currency: string }>) {
        if (!symbols.has(holding.symbol)) symbols.set(holding.symbol, holding.currency || 'EUR');
    }

    const quotes = new Map<string, Awaited<ReturnType<typeof fetchDailyClose>>>();
    const failed: string[] = [];
    const pending: string[] = [];
    const list = [...symbols.entries()];
    for (let i = 0; i < list.length; i += 4) {
        const batch = list.slice(i, i + 4);
        const results = await Promise.allSettled(
            batch.map(([symbol, currency]) => fetchDailyClose(symbol, currency)),
        );
        results.forEach((result, index) => {
            const [symbol] = batch[index];
            if (result.status === 'fulfilled') quotes.set(symbol, result.value);
            else if (result.reason instanceof MarketNotClosedError) pending.push(symbol);
            else failed.push(symbol);
        });
    }

    const rows = ((holdings ?? []) as Array<{ user_id: string; symbol: string }>)
        .filter(holding => quotes.has(holding.symbol))
        .map(holding => {
            const quote = quotes.get(holding.symbol)!;
            return {
                user_id: holding.user_id,
                symbol: holding.symbol,
                price_date: quote.price_date,
                close: quote.close,
                currency: quote.currency,
                source: 'auto',
                fetched_at: new Date().toISOString(),
            };
        });

    // Deduplicate on (user_id, symbol, price_date) before upserting.
    const unique = new Map<string, typeof rows[number]>();
    for (const row of rows) {
        unique.set(`${row.user_id}|${row.symbol}|${row.price_date}`, row);
    }

    let updated = 0;
    if (unique.size > 0) {
        const { data: inserted, error } = await admin
            .from('investment_prices')
            .upsert([...unique.values()], {
                onConflict: 'user_id,symbol,price_date',
                ignoreDuplicates: true,
            })
            .select('id');
        if (error) return json({ error: error.message }, 500);
        updated = inserted?.length ?? 0;
    }

    return json({ updated, symbols: symbols.size, failed, pending });
});
