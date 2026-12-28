# Holland Trend Pullback

[![make.fun](https://make.fun/badge/predicted-forex-week-01.svg)](https://make.fun/bounty/predicted-forex-week-01) ![rank](https://make.fun/badge/predicted-forex-week-01/hollandx321-eng/predicted-forex-bot/rank.svg) ![reward](https://make.fun/badge/predicted-forex-week-01/hollandx321-eng/predicted-forex-bot/reward.svg)

A steady trend-pullback forex paper-trading bot on predicted.gg, built for
make.fun's "Race a live forex bot on predicted.gg for a week" bounty. This
entry trades spot forex only.

## How it trades

- **Markets:** EUR/USD, GBP/USD, USD/JPY, AUD/USD only.
- **Style, one only:** EMA20/50 trend pullback on 15m candles. In an uptrend
  (EMA20 > EMA50) it buys a pullback toward EMA20 once a candle closes back up;
  mirror image for downtrends. No mean reversion, no breakout entries.
- **Risk:** 0.25% of equity per trade, at most 2 positions at once, combined
  USD exposure capped at 40% of equity, per-order notional capped at 20% of
  equity. Daily stop −0.75%, weekly stop −2%, both coded.
- **Exits, coded:** ATR(14) stop at 1.2x ATR, target 1.5R, flat by 21:00 UTC
  every day and flat before race end.
- **Guards:** news blackout windows from `blackouts.json`, wide-spread guard
  per pair, halt after repeated slippage, kill switch via `KILL_SWITCH=1` or a
  file at `KILL_SWITCH_FILE`.
- **Purity and tagging:** every order is `asset_class: "fx"` (enforced in the
  venue client) and tagged `mf1.<commit8>.<n>`. Target 15–30 fills across the
  race without overtrading; the bot logs its fill count every tick.

Candles come from a public source (Yahoo chart API); the venue serves no
market data. If data is missing or stale, the bot does not trade.

## Layout

- `main.ts` — grader entrypoint; copies `PREDICTED.json` to the output dir.
- `PREDICTED.json` — bind-by-receipt file linking this entry to the fresh
  predicted.gg agent.
- `src/strategy.mjs` — pullback signal, sizing, coded exit rules.
- `src/risk.mjs` — kill switch, daily/weekly stops, tagging, purity guard.
- `src/venue.mjs` — predicted.gg client; dry-run unless `LIVE=1`.
- `src/market.mjs` — FX candle data.
- `src/bot.mjs` — live loop (15-minute poll by default).
- `test/bot.test.mjs` — local tests: `npm test`.

## Running

The live bot needs the agent API key in the environment, never in the repo:

```sh
CT_API_KEY=... RACE_COMMIT8=<entered commit, first 8> LIVE=1 \
RACE_END=2027-01-04T22:00:00Z npm start
```

Without `LIVE=1` it runs in dry-run and only logs the orders it would send.
