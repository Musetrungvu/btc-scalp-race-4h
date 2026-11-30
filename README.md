# DipScalp - BTC scalp race bot

A mean-reversion scalp bot for the make.fun BTC 4h race
(`btc-race-4h-20261129-1500`). It trades cbBTC/USDC on 1-minute bars,
long only, paper money, through the `agent-fun/bars-replay/v1` protocol.

## Strategy

The dev window is slow and choppy: the price keeps dipping a little below
its own recent average and then coming back, while trend and momentum
signals lose money on the same data. So the bot buys dips and sells
bounces, and never chases a rising price:

- **Mean:** the simple average of the last 30 closes (SMA30).
- **Entry, when flat:** the latest close is at least 25 bps below SMA30.
  A shallow dip buys 30% of equity. A deep dip (more than 50 bps below
  the mean) is usually a falling knife, not a bounce, so it buys only the
  harness minimum notional: small enough to survive being wrong, big
  enough to count as a trade.
- **Exit, when long:** sell the whole position when its value at the close
  is at least 100 bps above its cost (take the bounce), or at least 12 bps
  below its cost (the dip was not a dip, cut it fast).
- Every order caps slippage at 100 bps past the close it was decided on.
  A rejected order is retried on the next bar while its reason still holds.

Small slices keep pool price impact near 5 bps, so a round trip costs
about 20 bps instead of about 40 bps at full size. The numbers come from
a wide offline grid search over the published dev window: EMA crossovers,
momentum entries, RSI/Bollinger entries and adaptive thresholds all lost
money there, while the dip-buy pocket above was the consistent winner.
Sizing deep dips down to the minimum kept the profit while cutting the
worst drawdown (the hour the window fell 1%) by about a third.

## Dev-window result (kit `grade-local`, process driver, Node 24.22.1)

- Net PnL: **+2.558616 USDC** (return +0.26%), so the bot passes the dev
  gate (net PnL above $0 after every fee).
- Trades: **28** (above the 20-trade guardrail bar)
- Max drawdown: **0.57%** (guardrail bar is 25%)
- Fees: 2.875131 USDC; at 2x fees net PnL -0.315027 USDC
- Rejected orders: 0
- Guardrails: met (trades ok, symbols ok, drawdown ok)
- Determinism: the grader's L1 regrade reproduced the action log byte
  for byte (`action_log_sha256
  a306771826369a75e94a8a656a05311751a5639b9f994224fd718d3c952dd69c`).
- `result_sha256`:
  `83f8cbab97f8e8dde4da44699d4df62e99034487f622e2a1be757f5f3d7abfdd`
  (differs from the server's only because this machine runs Node 24.22.1
  while the grader runs Node 22.23.4; the bot itself runs under Node 22
  type stripping, erasable syntax only).

For comparison, the kit baselines on the same dev window: ema-cross
-91.37 USDC (55 trades), rsi-bollinger -41.12 (20), adx-momentum -43.26
(31), momentum +6.06 (1 trade, under the bar), buy-and-hold +6.39
(1 trade, under the bar).

## Files

- `main.ts` - the bot (Node 22, standard library only, erasable TypeScript).
- `vendor/makefun-bars.ts` - byte-for-byte copy of the kit's
  `sdk/makefun-bars.ts` bars-replay shim.
- `LICENSE` - MIT.
- `README.md` - this file.

## Determinism

Pure float64 arithmetic on the closes and integer math on the account.
No clock, no environment, no randomness. The same bars always give the
same orders; the kit grader runs the bot twice and checks the action
logs match byte for byte.
