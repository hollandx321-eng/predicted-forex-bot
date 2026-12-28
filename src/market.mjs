// Market data the venue does not serve: FX candles from the Yahoo chart API.
// Read-only public source; if it is stale or missing the bot does not trade.

export const YAHOO_SYMBOL = {
  'EUR-USD': 'EURUSD=X',
  'GBP-USD': 'GBPUSD=X',
  'USD-JPY': 'USDJPY=X',
  'AUD-USD': 'AUDUSD=X',
};
// Venue symbols carry a feed suffix (EUR-USD.MASSIVE_FX); candles key by base pair.
export function yahooSymbolFor(venueSymbol) {
  return YAHOO_SYMBOL[venueSymbol.split('.')[0]];
}

export async function yahooCandles(symbol, interval = '15m', range = '5d') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`yahoo ${symbol} -> ${res.status}`);
  const json = await res.json();
  const r = json.chart?.result?.[0];
  if (!r) throw new Error(`yahoo ${symbol}: empty result`);
  const q = r.indicators.quote[0];
  const candles = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    candles.push({ t: r.timestamp[i] * 1000, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i] });
  }
  return candles;
}
