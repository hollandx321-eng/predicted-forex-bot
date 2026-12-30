// Live loop: EMA20/50 trend-pullback forex on predicted.gg.
// Dry-run unless LIVE=1 and RACE_COMMIT8 are set. No order is ever sent
// before the initial make.fun entry is in and tagging is locked to its commit.
import fs from 'node:fs';
import { RiskGuard, logEvent, loadState, saveState } from './risk.mjs';
import { Venue } from './venue.mjs';
import { yahooCandles, yahooSymbolFor } from './market.mjs';
import { CONFIG, pullbackSignal, signalDiagnostics, planTrade, isBlackout, exitDecision, entryOrder, closeOrder } from './strategy.mjs';

const STATE_PATH = process.env.STATE_PATH || 'state/bot.json';
const RACE_END = process.env.RACE_END || null;

function blackoutWindows() {
  try { return JSON.parse(fs.readFileSync(process.env.BLACKOUT_PATH || 'blackouts.json', 'utf8')); }
  catch { return []; }
}

export async function runOnce(venue, guard, now = new Date()) {
  const account = await venue.account();
  const equity = Number(account.equity);
  const gate = guard.check(equity, now);
  guard.state.positions = guard.state.positions || [];
  logEvent('tick', { equity, gate: gate.reason, fills: guard.state.fills, open: guard.state.positions.length });
  if (!gate.allowed) return { traded: false, reason: gate.reason };
  if (guard.state.slippageStreak >= CONFIG.maxSlippageStreak) {
    logEvent('halt', { reason: 'repeated_slippage' });
    return { traded: false, reason: 'repeated_slippage' };
  }

  // Latest prices per pair, also used for exits.
  const prices = {};
  const candlesByPair = {};
  for (const pair of CONFIG.pairs) {
    try {
      const candles = await yahooCandles(yahooSymbolFor(pair), '15m', '5d');
      candlesByPair[pair] = candles;
      prices[pair] = candles[candles.length - 1].close;
    } catch (e) { logEvent('data.error', { pair, message: String(e.message || e) }); }
  }

  // Exits first: stop, target, flat end of day, flat at race end.
  for (const pos of [...guard.state.positions]) {
    const price = prices[pos.pair];
    if (price == null) continue;
    const why = exitDecision({ position: pos, price, now, raceEnd: RACE_END });
    if (why) {
      const tag = guard.nextTag(process.env.RACE_COMMIT8);
      await venue.placeOrder(closeOrder(pos, tag));
      guard.state.positions = guard.state.positions.filter(p => p !== pos);
      logEvent('position.closed', { why, pair: pos.pair, price });
    }
  }

  if (isBlackout(now, blackoutWindows())) { logEvent('no_trade', { reason: 'news_blackout' }); return { traded: false, reason: 'news_blackout' }; }
  if (now.getUTCHours() >= CONFIG.flatByUtcHour) return { traded: false, reason: 'flat_end_of_day' };

  for (const pair of CONFIG.pairs) {
    const candles = candlesByPair[pair];
    if (!candles) continue;
    // Logging only: per-pair signal diagnostics every tick (EMA gap,
    // distance from EMA20 in ATR, candle direction, no-signal reason).
    logEvent('signal.diagnostic', { pair, ...signalDiagnostics(candles) });
    const signal = pullbackSignal(candles);
    if (!signal) continue;
    const plan = planTrade({ pair, signal, equity, openPositions: guard.state.positions });
    if (!plan) { logEvent('no_trade', { pair, reason: 'risk_caps' }); continue; }
    const tag = guard.nextTag(process.env.RACE_COMMIT8);
    const out = await venue.placeOrder(entryOrder(plan, tag));
    guard.state.positions.push({ ...plan, qty: plan.qty });
    if (!out.dry_run) guard.state.fills += 1;
    logEvent('position.opened', { plan, tag });
    return { traded: true, plan };
  }
  return { traded: false, reason: 'no_signal' };
}

async function main() {
  const guard = new RiskGuard(
    { dailyStopPct: CONFIG.dailyStopPct, weeklyStopPct: CONFIG.weeklyStopPct, allowedAssetClass: 'fx' },
    loadState(STATE_PATH),
  );
  const venue = new Venue(guard);
  const intervalMs = Number(process.env.POLL_MS || 15 * 60 * 1000);
  for (;;) {
    try { await runOnce(venue, guard); } catch (e) { logEvent('tick.error', { message: String(e.message || e) }); }
    saveState(STATE_PATH, guard.state);
    if (process.env.ONCE === '1') break;
    await new Promise(r => setTimeout(r, intervalMs));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main();
