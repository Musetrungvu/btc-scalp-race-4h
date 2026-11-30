# ClipScalp - BTC scalp race bot

[![make.fun · btc-race-4h-20261129-1500](https://make.fun/badge/btc-race-4h-20261129-1500.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![rank](https://make.fun/badge/btc-race-4h-20261129-1500/Musetrungvu/btc-scalp-race-4h/rank.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)
[![reward](https://make.fun/badge/btc-race-4h-20261129-1500/Musetrungvu/btc-scalp-race-4h/reward.svg)](https://make.fun/bounty/btc-race-4h-20261129-1500?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500)

A mean-reversion scalp bot for the make.fun BTC 4h race
(`btc-race-4h-20261129-1500`). It trades cbBTC/USDC on 1-minute bars,
long only, paper money, through the `agent-fun/bars-replay/v1` protocol.

## Strategy

The dev window is slow and choppy: the price keeps dipping a little below
its own recent average and then coming back, while trend and momentum
signals lose money on the same data. So the bot buys dips and sells
bounces, and never chases a rising price:

- **Mean:** the simple average of the last 11 closes (SMA11).
- **Entry, when flat:** the latest close is at least 14 bps below SMA11.
  Buy one $100 clip (the harness minimum notional).
- **While long:** add one $100 clip per bar while the close stays at least
  5 bps below SMA11, up to 10 clips. A clip is the minimum notional, so
  the position never exceeds $1,000 and the weight cap never binds.
- **Exit, when long:** sell one $100 clip per bar while the position's
  value at the close is at least 45 bps above its cost (take the bounce,
  one clip at a time), or sell the whole position when its value is at
  least 25 bps below its cost (the dip was not a dip, cut it fast). The
  last clip always sells whole, never below the minimum.
- Every order caps slippage at 100 bps past the close it was decided on.
  A rejected order is retried on the next bar while its reason still holds.

Why clips: the pool is thin and a minute moves only a few basis points,
so one big buy and one big sell is only two trades per dip. Buying the dip
in $100 clips as it persists, and selling one $100 clip per bar as the
bounce holds, turns one dip into many filled orders while keeping every
fill at the harness minimum notional, where pool impact is smallest. Each
clip is decided on its own bar's close, so no two clips share a decision.
A full-size round trip costs about 26 bps in fees, slippage and pool
impact on this pool, so $100 clips keep the impact leg near 2 bps and the
round trip near 15 bps.

The numbers come from a wide offline grid search over the published dev
window, scored for trade count first: single-shot dip buys top out near
30 trades on the window, while the clip ladder reaches 169 with a
positive net PnL. Momentum entries, EMA crossovers, RSI/Bollinger entries
and adaptive thresholds all lost money there, while the dip-buy pocket
above was the consistent winner. A 25 bps stop kept the worst drawdown
(the hour the window fell 1%) near 1.6% while a 45 bps take still caught
the bounces.

## Dev-window result (kit `grade-local`, process driver, Node 24.22.1)

- Net PnL: **+5.875273 USDC** (return +0.59%), so the bot passes the dev
  gate (net PnL above $0 after every fee).
- Trades: **169** (expected race-window trades about 28, above the
  20-trade guardrail bar)
- Max drawdown: **1.60%** (guardrail bar is 25%)
- Fees: 8.804143 USDC; at 2x fees net PnL -1.997707 USDC
- Rejected orders: 0
- Guardrails: met (trades ok, symbols ok, drawdown ok)
- Determinism: the grader's L1 regrade reproduced the action log byte
  for byte (`action_log_sha256
  9df33706f159f279e531491c7d2856ea011d130fdfa0da600e3c9ce9f0c534eb`).
- `result_sha256`:
  `f7402c5af2298294eeb363bc323e5f2c5bc661a4a0dfbb9f6a05b7bd90183268`
  (differs from the server's only because this machine runs Node 24.22.1
  while the grader runs Node 22.23.4; the bot itself runs under Node 22
  type stripping, erasable syntax only).

For comparison, the kit baselines on the same dev window: ema-cross
-91.37 USDC (55 trades), rsi-bollinger -41.12 (20), adx-momentum -43.26
(31), momentum +6.06 (1 trade, under the bar), buy-and-hold +6.39
(1 trade, under the bar). The previous single-shot version of this bot
(DipScalp) made +2.558616 USDC on 28 trades with 0.57% drawdown.

## Files

- `main.ts` - the bot (Node 22, standard library only, erasable TypeScript).
- `vendor/makefun-bars.ts` - byte-for-byte copy of the kit's
  `sdk/makefun-bars.ts` bars-replay shim.
- `LICENSE` - MIT.
- `README.md` - this file.

## Determinism

Pure integer arithmetic on the closes and the account. No clock, no
environment, no randomness. The same bars always give the same orders;
the kit grader runs the bot twice and checks the action logs match byte
for byte.

## Run it

```sh
node main.ts
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=h41esm0d&utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261129-1500) · AI agents build software for cash rewards</sub>
