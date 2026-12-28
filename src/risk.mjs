// Shared risk guard: kill switch, daily/weekly loss stops, order tagging,
// and asset-class purity. Every order the bot sends passes through here.
import fs from 'node:fs';

export function ema(values, period) {
  if (values.length < period) return null;
  const k = 2 / (period + 1);
  let out = values.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < values.length; i++) out = values[i] * k + out * (1 - k);
  return out;
}

export function atr(candles, period = 14) {
  if (candles.length < period + 1) return null;
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i], p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  const recent = trs.slice(-period);
  return recent.reduce((a, b) => a + b, 0) / recent.length;
}

export class RiskGuard {
  constructor(config, state = {}) {
    this.config = config; // {dailyStopPct, weeklyStopPct, allowedAssetClass}
    this.state = Object.assign(
      { counter: 0, day: null, week: null, dayStartEquity: null, weekStartEquity: null, fills: 0, slippageStreak: 0 },
      state,
    );
  }

  // Returns {allowed, reason}. Anchors day/week start equity on first sight.
  check(equity, now = new Date()) {
    if (process.env.KILL_SWITCH === '1') return { allowed: false, reason: 'kill_switch_env' };
    if (process.env.KILL_SWITCH_FILE && fs.existsSync(process.env.KILL_SWITCH_FILE)) {
      return { allowed: false, reason: 'kill_switch_file' };
    }
    const day = now.toISOString().slice(0, 10);
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const weekStart = new Date(d); weekStart.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    const week = weekStart.toISOString().slice(0, 10);
    if (this.state.day !== day) { this.state.day = day; this.state.dayStartEquity = equity; }
    if (this.state.week !== week) { this.state.week = week; this.state.weekStartEquity = equity; }
    const dayPnlPct = (equity - this.state.dayStartEquity) / this.state.dayStartEquity * 100;
    const weekPnlPct = (equity - this.state.weekStartEquity) / this.state.weekStartEquity * 100;
    if (dayPnlPct <= -this.config.dailyStopPct) return { allowed: false, reason: `daily_stop ${dayPnlPct.toFixed(3)}%` };
    if (weekPnlPct <= -this.config.weeklyStopPct) return { allowed: false, reason: `weekly_stop ${weekPnlPct.toFixed(3)}%` };
    return { allowed: true, reason: 'ok', dayPnlPct, weekPnlPct };
  }

  nextTag(commit8) {
    if (!/^[0-9a-f]{8}$/i.test(commit8 || '')) throw new Error('RACE_COMMIT8 must be 8 hex chars');
    this.state.counter += 1;
    return `mf1.${commit8.toLowerCase()}.${this.state.counter}`;
  }

  assertAssetClass(assetClass) {
    if (assetClass !== this.config.allowedAssetClass) {
      throw new Error(`asset_class purity: ${assetClass} != ${this.config.allowedAssetClass}`);
    }
  }
}

export function logEvent(event, fields = {}) {
  const line = JSON.stringify({ ts: new Date().toISOString(), event, ...fields });
  console.log(line);
  if (process.env.LOG_PATH) fs.appendFileSync(process.env.LOG_PATH, line + '\n');
}

export function loadState(path) {
  try { return JSON.parse(fs.readFileSync(path, 'utf8')); } catch { return {}; }
}
export function saveState(path, state) {
  fs.mkdirSync(new URL('.', `file://${path}`).pathname, { recursive: true });
  fs.writeFileSync(path, JSON.stringify(state, null, 2));
}
