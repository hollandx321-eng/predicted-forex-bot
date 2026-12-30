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

// Simple Yahoo intervals the bot may request: minutes, hours, or days
// (e.g. '15m', '1h', '1d'). Returns the interval length in milliseconds.
export function intervalMs(interval = '15m') {
  const match = /^(\d+)(m|h|d)$/.exec(interval);
  if (!match) throw new Error(`unsupported interval: ${interval}`);
  const unitMs = { m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2]];
  return Number(match[1]) * unitMs;
}

// Parse a Yahoo chart response into OHLC candles.
//
// Yahoo appends a synthetic final bar stamped at the current time (not on an
// interval boundary, e.g. 02:25:45Z for a 15m chart) with
// open=high=low=close=current price. That flat bar is not a real candle: as
// the last candle it can never satisfy a directional close (close>open or
// close<open), so it silently blocks every signal. Keep only bars aligned to
// the start of an interval (timestamp % intervalMs == 0); a genuinely flat
// aligned candle is real data and is retained.
export function parseYahooCandles(json, interval = '15m') {
  const r = json.chart?.result?.[0];
  if (!r) throw new Error('yahoo: empty result');
  const stepMs = intervalMs(interval);
  const q = r.indicators.quote[0];
  const candles = [];
  for (let i = 0; i < r.timestamp.length; i++) {
    if (q.close[i] == null) continue;
    const t = r.timestamp[i] * 1000;
    if (t % stepMs !== 0) continue; // synthetic non-aligned final bar
    candles.push({ t, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i] });
  }
  return candles;
}

export async function yahooCandles(symbol, interval = '15m', range = '5d') {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${interval}&range=${range}`;
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`yahoo ${symbol} -> ${res.status}`);
  const json = await res.json();
  if (!json.chart?.result?.[0]) throw new Error(`yahoo ${symbol}: empty result`);
  return parseYahooCandles(json, interval);
}
