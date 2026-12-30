import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RiskGuard } from '../src/risk.mjs';
import { CONFIG, pullbackSignal, signalDiagnostics, planTrade, isBlackout, spreadTooWide, exitDecision, entryOrder } from '../src/strategy.mjs';
import { intervalMs, parseYahooCandles } from '../src/market.mjs';

const guard = () => new RiskGuard({ dailyStopPct: 0.75, weeklyStopPct: 2, allowedAssetClass: 'fx' });

test('kill switch blocks trading', () => {
  process.env.KILL_SWITCH = '1';
  assert.equal(guard().check(100000).allowed, false);
  delete process.env.KILL_SWITCH;
});

test('daily and weekly stops block trading', () => {
  const g = guard();
  const mon = new Date('2026-12-28T15:00:00Z');
  assert.equal(g.check(100000, mon).allowed, true);
  assert.equal(g.check(99200, mon).allowed, false);
  const g2 = guard();
  g2.check(100000, mon);
  const tue = new Date('2026-12-29T15:00:00Z');
  g2.check(98500, tue);
  assert.equal(g2.check(97900, tue).allowed, false);
});

test('tagging format mf1.<commit8>.<n> increments', () => {
  const g = guard();
  assert.equal(g.nextTag('abcd1234'), 'mf1.abcd1234.1');
  assert.equal(g.nextTag('abcd1234'), 'mf1.abcd1234.2');
  assert.throws(() => g.nextTag('nope'));
});

test('asset-class purity rejects non-fx orders', () => {
  const g = guard();
  g.assertAssetClass('fx');
  assert.throws(() => g.assertAssetClass('option'));
  assert.throws(() => g.assertAssetClass('crypto'));
});

function uptrendPullbackCandles() {
  const candles = [];
  let price = 1.10;
  for (let i = 0; i < 70; i++) {
    price += 0.0004; // steady uptrend, EMA20 > EMA50
    candles.push({ t: i, open: price - 0.0006, high: price + 0.0008, low: price - 0.0008, close: price });
  }
  // Pullback toward EMA20, then a bullish close back up.
  const top = price;
  candles.push({ t: 70, open: top, high: top + 0.0004, low: top - 0.0034, close: top - 0.0030 });
  candles.push({ t: 71, open: top - 0.0030, high: top - 0.0018, low: top - 0.0032, close: top - 0.0022 });
  return candles;
}

test('pullback signal fires long in an uptrend pullback', () => {
  const signal = pullbackSignal(uptrendPullbackCandles());
  assert.ok(signal, 'expected a signal');
  assert.equal(signal.direction, 'long');
  assert.ok(signal.stopDistance > 0);
});

test('signalDiagnostics mirrors pullbackSignal and reports EMA gap / ATR distance / candle direction', () => {
  const candles = uptrendPullbackCandles();
  const diag = signalDiagnostics(candles);
  assert.equal(diag.signal, pullbackSignal(candles).direction);
  assert.equal(diag.reason, 'signal_long');
  assert.equal(diag.trend, 'up');
  assert.ok(diag.emaGap > 0 && diag.emaGapAtr > 0);
  assert.ok(diag.absDistanceFromEma20Atr <= 0.8);
  assert.equal(diag.candleDirection, 'up');
  assert.equal(diag.closeVsPrev, 'up');
  // No-signal cases explain themselves without firing.
  assert.equal(signalDiagnostics(candles.slice(0, 30)).reason, 'insufficient_candles');
  const far = uptrendPullbackCandles();
  far[far.length - 1] = { ...far[far.length - 1], open: 1.20, high: 1.201, low: 1.199, close: 1.2005 };
  const farDiag = signalDiagnostics(far);
  assert.equal(farDiag.signal, null);
  assert.equal(pullbackSignal(far), null);
});

test('planTrade caps risk at 0.25% and target at >=1.2R', () => {
  const signal = { direction: 'long', entry: 1.17, atr: 0.002, stopDistance: 0.0024 };
  const plan = planTrade({ pair: 'EUR-USD.MASSIVE_FX', signal, equity: 100000, openPositions: [] });
  assert.ok(plan);
  assert.ok(plan.riskUsd <= 250.01);
  assert.ok((plan.target - plan.entry) >= 1.2 * (plan.entry - plan.stop));
  const order = entryOrder(plan, 'mf1.abcd1234.1');
  assert.equal(order.asset_class, 'fx');
  assert.equal(order.side, 'buy');
});

test('planTrade refuses a third position and a duplicate pair', () => {
  const signal = { direction: 'long', entry: 1.17, atr: 0.002, stopDistance: 0.0024 };
  const two = [{ symbol: 'GBP-USD.MASSIVE_FX', market_value: '1000' }, { symbol: 'AUD-USD.MASSIVE_FX', market_value: '1000' }];
  assert.equal(planTrade({ pair: 'EUR-USD.MASSIVE_FX', signal, equity: 100000, openPositions: two }), null);
  assert.equal(planTrade({ pair: 'EUR-USD.MASSIVE_FX', signal, equity: 100000, openPositions: [{ symbol: 'EUR-USD.MASSIVE_FX', market_value: '1000' }] }), null);
});

test('blackout, spread guard, and exit rules', () => {
  const now = new Date('2026-12-28T15:00:00Z');
  assert.equal(isBlackout(now, [{ start: '2026-12-28T14:30:00Z', end: '2026-12-28T15:30:00Z' }]), true);
  assert.equal(isBlackout(now, []), false);
  assert.equal(spreadTooWide('EUR-USD.MASSIVE_FX', 1.1700, 1.1705), true);
  assert.equal(spreadTooWide('EUR-USD.MASSIVE_FX', 1.1700, 1.1701), false);
  const pos = { pair: 'EUR-USD.MASSIVE_FX', direction: 'long', stop: 1.167, target: 1.174 };
  assert.equal(exitDecision({ position: pos, price: 1.166, now }), 'stop_loss');
  assert.equal(exitDecision({ position: pos, price: 1.175, now }), 'take_profit');
  assert.equal(exitDecision({ position: pos, price: 1.170, now: new Date('2026-12-28T21:30:00Z') }), 'flat_end_of_day');
});

// Yahoo chart response shape, built from candle objects (t in ms).
function yahooJson(candles) {
  return {
    chart: {
      result: [{
        timestamp: candles.map((c) => c.t / 1000),
        indicators: {
          quote: [{
            open: candles.map((c) => c.open),
            high: candles.map((c) => c.high),
            low: candles.map((c) => c.low),
            close: candles.map((c) => c.close),
          }],
        },
      }],
    },
  };
}

test('parseYahooCandles drops the synthetic flat non-aligned final bar', () => {
  const aligned = [
    { t: Date.parse('2026-12-30T02:00:00Z'), open: 1.1700, high: 1.1705, low: 1.1698, close: 1.1703 },
    { t: Date.parse('2026-12-30T02:15:00Z'), open: 1.1703, high: 1.1708, low: 1.1701, close: 1.1706 },
  ];
  // Yahoo's appended bar: stamped "now" (02:25:45Z, off the 15m boundary),
  // flat at the current price.
  const synthetic = { t: Date.parse('2026-12-30T02:25:45Z'), open: 1.1706, high: 1.1706, low: 1.1706, close: 1.1706 };
  assert.deepEqual(parseYahooCandles(yahooJson([...aligned, synthetic]), '15m'), aligned);
});

test('parseYahooCandles keeps aligned candles, including a genuinely flat one', () => {
  assert.equal(intervalMs('15m'), 15 * 60_000);
  assert.equal(intervalMs('1h'), 3_600_000);
  assert.equal(intervalMs('1d'), 86_400_000);
  const aligned = [
    { t: Date.parse('2026-12-30T02:00:00Z'), open: 1.1700, high: 1.1705, low: 1.1698, close: 1.1703 },
    // Flat, but on the interval boundary: real data, must be retained.
    { t: Date.parse('2026-12-30T02:15:00Z'), open: 1.1703, high: 1.1703, low: 1.1703, close: 1.1703 },
    { t: Date.parse('2026-12-30T02:30:00Z'), open: 1.1703, high: 1.1709, low: 1.1702, close: 1.1707 },
  ];
  assert.deepEqual(parseYahooCandles(yahooJson(aligned), '15m'), aligned);
});

test('filtering the synthetic flat bar restores the pullback long signal', () => {
  const base = Date.parse('2026-12-30T00:00:00Z');
  const aligned = uptrendPullbackCandles()
    .map((c, i) => ({ ...c, t: base + i * intervalMs('15m') }));
  const last = aligned[aligned.length - 1];
  const synthetic = {
    t: last.t + 10 * 60_000 + 45_000, // "now", off the 15m boundary
    open: last.close, high: last.close, low: last.close, close: last.close,
  };
  // The bug: the flat synthetic bar as last candle blocks the signal.
  assert.equal(pullbackSignal([...aligned, synthetic]), null);
  // After parsing/filtering, the same long signal as without the synthetic bar.
  const parsed = parseYahooCandles(yahooJson([...aligned, synthetic]), '15m');
  assert.deepEqual(parsed, aligned);
  const signal = pullbackSignal(parsed);
  assert.deepEqual(signal, pullbackSignal(aligned));
  assert.equal(signal.direction, 'long');
});
