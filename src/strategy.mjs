// One style only: EMA20/50 trend pullback on four major pairs.
// ATR stop, target at least 1.2R, flat at end of day, news blackout,
// stop on wide spreads or repeated slippage.
import { ema, atr } from './risk.mjs';

export const CONFIG = {
  pairs: ['EUR-USD.MASSIVE_FX', 'GBP-USD.MASSIVE_FX', 'USD-JPY.MASSIVE_FX', 'AUD-USD.MASSIVE_FX'],
  riskPctPerTrade: 0.25,       // % of equity
  maxPositions: 2,
  maxUsdExposurePct: 40,       // combined USD notional as % of equity
  maxNotionalPct: 20,          // per order, safely under the venue size cap
  dailyStopPct: 0.75,
  weeklyStopPct: 2,
  atrStopMultiple: 1.2,
  targetR: 1.5,                // >= 1.2R as required
  maxSpreadPips: { 'EUR-USD': 2, 'GBP-USD': 3, 'USD-JPY': 3, 'AUD-USD': 3 }, // keyed by base pair
  maxSlippageStreak: 3,
  flatByUtcHour: 21,           // flat before the 22:00 UTC forex day end
};

export function basePair(pair) { return pair.split('.')[0]; }
export function pipSize(pair) { return basePair(pair) === 'USD-JPY' ? 0.01 : 0.0001; }

// Logging-only diagnostics for the pullback signal: EMA gap, distance from
// EMA20 in ATR units, and candle direction, plus why no signal fired.
// Mirrors pullbackSignal's inputs/thresholds for reporting; it never
// influences the signal, gates, sizing, or risk.
export function signalDiagnostics(candles, config = CONFIG) {
  const base = { candles: candles?.length ?? 0 };
  if (!candles || candles.length < 60) return { ...base, reason: 'insufficient_candles', signal: null };
  const closes = candles.map(c => c.close);
  const fast = ema(closes, 20), slow = ema(closes, 50);
  const a = atr(candles, 14);
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const candleDirection = last.close > last.open ? 'up' : last.close < last.open ? 'down' : 'flat';
  const closeVsPrev = last.close > prev.close ? 'up' : last.close < prev.close ? 'down' : 'flat';
  if (fast == null || slow == null || !a) {
    return { ...base, emaFast: fast, emaSlow: slow, atr: a ?? null, lastClose: last.close,
             candleDirection, closeVsPrev, reason: 'missing_indicator', signal: null };
  }
  const emaGap = fast - slow;
  const distanceFromFast = last.close - fast;
  const trend = fast > slow ? 'up' : fast < slow ? 'down' : 'flat';
  const nearFast = Math.abs(distanceFromFast) <= 0.8 * a;
  let signal = null, reason;
  if (!nearFast) reason = 'too_far_from_ema20';
  else if (fast > slow && last.close > last.open && last.close > prev.close) { signal = 'long'; reason = 'signal_long'; }
  else if (fast < slow && last.close < last.open && last.close < prev.close) { signal = 'short'; reason = 'signal_short'; }
  else reason = 'no_pullback_candle';
  return {
    ...base,
    emaFast: fast, emaSlow: slow,
    emaGap, emaGapAtr: Number((emaGap / a).toFixed(4)),
    atr: a, lastClose: last.close,
    distanceFromEma20: distanceFromFast,
    distanceFromEma20Atr: Number((distanceFromFast / a).toFixed(4)),
    absDistanceFromEma20Atr: Number((Math.abs(distanceFromFast) / a).toFixed(4)),
    nearEma20: nearFast, maxDistanceAtr: 0.8,
    trend, candleDirection, closeVsPrev,
    reason, signal,
  };
}

// Pullback signal: EMA20 above EMA50 (uptrend), price pulled back near EMA20,
// last candle closes back in the trend direction. Mirror for downtrend.
export function pullbackSignal(candles, config = CONFIG) {
  if (candles.length < 60) return null;
  const closes = candles.map(c => c.close);
  const fast = ema(closes, 20), slow = ema(closes, 50);
  const a = atr(candles, 14);
  if (fast == null || slow == null || !a) return null;
  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  const nearFast = Math.abs(last.close - fast) <= 0.8 * a;
  if (!nearFast) return null;
  if (fast > slow && last.close > last.open && last.close > prev.close) {
    return { direction: 'long', entry: last.close, atr: a, stopDistance: config.atrStopMultiple * a };
  }
  if (fast < slow && last.close < last.open && last.close < prev.close) {
    return { direction: 'short', entry: last.close, atr: a, stopDistance: config.atrStopMultiple * a };
  }
  return null;
}

export function planTrade({ pair, signal, equity, openPositions = [], config = CONFIG }) {
  if (openPositions.length >= config.maxPositions) return null;
  if (openPositions.some(p => (p.symbol || p.pair) === pair)) return null;
  const riskUsd = equity * config.riskPctPerTrade / 100;
  // Units so that stopDistance of adverse move loses about riskUsd.
  // For USD-JPY the quote currency is JPY, so convert at the entry price.
  let qty = basePair(pair) === 'USD-JPY'
    ? riskUsd * signal.entry / signal.stopDistance
    : riskUsd / signal.stopDistance;
  const notionalUsd = basePair(pair) === 'USD-JPY' ? qty : qty * signal.entry;
  const maxNotional = equity * config.maxNotionalPct / 100;
  if (notionalUsd > maxNotional) qty = qty * maxNotional / notionalUsd;
  qty = Math.floor(qty);
  if (qty < 1) return null;
  const usdExposure = openPositions.reduce((sum, p) => sum + Math.abs(Number(p.market_value || 0)), 0)
    + (basePair(pair) === 'USD-JPY' ? qty : qty * signal.entry);
  if (usdExposure > equity * config.maxUsdExposurePct / 100) return null;
  const dir = signal.direction === 'long' ? 1 : -1;
  return {
    pair, direction: signal.direction, qty,
    entry: signal.entry,
    stop: signal.entry - dir * signal.stopDistance,
    target: signal.entry + dir * signal.stopDistance * config.targetR,
    riskUsd: Math.min(riskUsd, qty * signal.stopDistance / (basePair(pair) === 'USD-JPY' ? signal.entry : 1)),
  };
}

export function isBlackout(now, windows = []) {
  return windows.some(w => now >= new Date(w.start) && now <= new Date(w.end));
}

export function spreadTooWide(pair, bid, ask, config = CONFIG) {
  if (bid == null || ask == null) return true;
  return (ask - bid) / pipSize(pair) > (config.maxSpreadPips[basePair(pair)] ?? 3);
}

// Coded exit check for an open position against the latest price.
export function exitDecision({ position, price, now = new Date(), raceEnd = null, config = CONFIG }) {
  if (raceEnd && now.getTime() >= new Date(raceEnd).getTime() - 3600000) return 'flat_race_end';
  if (now.getUTCHours() >= config.flatByUtcHour) return 'flat_end_of_day';
  const dir = position.direction === 'long' ? 1 : -1;
  if (dir * (price - position.stop) <= 0) return 'stop_loss';
  if (dir * (price - position.target) >= 0) return 'take_profit';
  return null;
}

export function entryOrder(plan, tag) {
  return {
    client_order_id: tag,
    symbol: plan.pair,
    asset_class: 'fx',
    side: plan.direction === 'long' ? 'buy' : 'sell',
    qty: String(plan.qty),
    type: 'market',
    time_in_force: 'gtc',
    position_effect: 'open',
  };
}

export function closeOrder(position, tag) {
  return {
    client_order_id: tag,
    symbol: position.pair,
    asset_class: 'fx',
    side: position.direction === 'long' ? 'sell' : 'buy',
    qty: String(Math.abs(Number(position.qty))),
    type: 'market',
    time_in_force: 'gtc',
    position_effect: 'close',
  };
}
