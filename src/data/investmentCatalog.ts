/**
 * Curated index/ETF presets for automatic daily price tracking.
 *
 * Symbols use Yahoo Finance's ticker.exchange convention, which is what the
 * `refresh-investment-prices` Edge Function resolves. They are suggestions, not
 * a closed list: users can search live or type any symbol their broker uses.
 */
export interface InvestmentPreset {
    symbol: string;
    name: string;
    exchange: string;
    currency: string;
    category: 'Equity index' | 'Bond' | 'Commodity' | 'Cash / Money market';
}

export const INVESTMENT_PRESETS: InvestmentPreset[] = [
    // Broad global / US equity
    { symbol: 'VUAA.MI', name: 'Vanguard S&P 500 UCITS ETF (Acc)', exchange: 'Milan', currency: 'EUR', category: 'Equity index' },
    { symbol: 'CSPX.L', name: 'iShares Core S&P 500 UCITS ETF (Acc)', exchange: 'London', currency: 'USD', category: 'Equity index' },
    { symbol: 'VOO', name: 'Vanguard S&P 500 ETF', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    { symbol: 'SPY', name: 'SPDR S&P 500 ETF Trust', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    { symbol: 'IWDA.L', name: 'iShares Core MSCI World UCITS ETF (Acc)', exchange: 'London', currency: 'USD', category: 'Equity index' },
    { symbol: 'IWDA.AS', name: 'iShares Core MSCI World UCITS ETF (Acc)', exchange: 'Amsterdam', currency: 'EUR', category: 'Equity index' },
    { symbol: 'EUNL.DE', name: 'iShares Core MSCI World UCITS ETF (Acc)', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    { symbol: 'URTH', name: 'iShares MSCI World ETF', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    { symbol: 'VWCE.DE', name: 'Vanguard FTSE All-World UCITS ETF (Acc)', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    { symbol: 'VWRL.AS', name: 'Vanguard FTSE All-World UCITS ETF (Dis)', exchange: 'Amsterdam', currency: 'EUR', category: 'Equity index' },
    { symbol: 'VXUS', name: 'Vanguard Total International Stock ETF', exchange: 'NASDAQ', currency: 'USD', category: 'Equity index' },
    { symbol: 'VTI', name: 'Vanguard Total Stock Market ETF', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    // Regional / thematic equity
    { symbol: 'CNDX.L', name: 'iShares NASDAQ 100 UCITS ETF (Acc)', exchange: 'London', currency: 'USD', category: 'Equity index' },
    { symbol: 'QQQ', name: 'Invesco QQQ Trust (Nasdaq-100)', exchange: 'NASDAQ', currency: 'USD', category: 'Equity index' },
    { symbol: 'EIMI.DE', name: 'iShares Core MSCI EM IMI UCITS ETF (Acc)', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    { symbol: 'VWO', name: 'Vanguard FTSE Emerging Markets ETF', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    { symbol: 'EXUS.DE', name: 'iShares MSCI World ex-USA UCITS ETF', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    { symbol: 'EXSA.L', name: 'iShares MSCI World ex-USA UCITS ETF', exchange: 'London', currency: 'USD', category: 'Equity index' },
    { symbol: 'VGK', name: 'Vanguard FTSE Developed Europe ETF', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    { symbol: 'MEUD.DE', name: 'iShares Core MSCI Europe UCITS ETF (Acc)', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    { symbol: 'ISF.L', name: 'iShares Core FTSE 100 UCITS ETF', exchange: 'London', currency: 'GBP', category: 'Equity index' },
    { symbol: 'EXS1.DE', name: 'iShares Core DAX UCITS ETF', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    { symbol: '1321.T', name: 'iShares Core Nikkei 225 ETF', exchange: 'Tokyo', currency: 'JPY', category: 'Equity index' },
    { symbol: 'EWJ', name: 'iShares MSCI Japan ETF', exchange: 'NYSE Arca', currency: 'USD', category: 'Equity index' },
    { symbol: 'EXSA.DE', name: 'iShares STOXX Europe 600 UCITS ETF', exchange: 'XETRA', currency: 'EUR', category: 'Equity index' },
    // Indices (Yahoo ^ symbols)
    { symbol: '^GSPC', name: 'S&P 500 Index', exchange: 'Index', currency: 'USD', category: 'Equity index' },
    { symbol: '^NDX', name: 'Nasdaq 100 Index', exchange: 'Index', currency: 'USD', category: 'Equity index' },
    { symbol: '^FTSE', name: 'FTSE 100 Index', exchange: 'Index', currency: 'GBP', category: 'Equity index' },
    { symbol: '^GDAXI', name: 'DAX Index', exchange: 'Index', currency: 'EUR', category: 'Equity index' },
    { symbol: '^N225', name: 'Nikkei 225 Index', exchange: 'Index', currency: 'JPY', category: 'Equity index' },
    { symbol: '^STOXX', name: 'STOXX Europe 600 Index', exchange: 'Index', currency: 'EUR', category: 'Equity index' },
    // Bonds, commodities, cash
    { symbol: 'AGGS.DE', name: 'iShares Core Global Aggregate Bond UCITS ETF', exchange: 'XETRA', currency: 'EUR', category: 'Bond' },
    { symbol: 'BND', name: 'Vanguard Total Bond Market ETF', exchange: 'NASDAQ', currency: 'USD', category: 'Bond' },
    { symbol: 'IEAC.L', name: 'iShares Core Corporate Bond UCITS ETF', exchange: 'London', currency: 'USD', category: 'Bond' },
    { symbol: 'SGLD.L', name: 'Invesco Physical Gold ETC', exchange: 'London', currency: 'USD', category: 'Commodity' },
    { symbol: 'XAUUSD=X', name: 'Gold Spot / US Dollar', exchange: 'FX', currency: 'USD', category: 'Commodity' },
    { symbol: 'XEON.DE', name: 'Xtrackers II EUR Overnight Rate Swap UCITS ETF', exchange: 'XETRA', currency: 'EUR', category: 'Cash / Money market' },
];

export const presetForSymbol = (symbol: string): InvestmentPreset | undefined =>
    INVESTMENT_PRESETS.find(preset => preset.symbol.toUpperCase() === symbol.trim().toUpperCase());
