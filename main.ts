// DipScalp: a mean-reversion scalp bot for the BTC 4h race.
//
// Idea, in one paragraph: on one-minute bars of a slow, choppy market the
// price keeps dipping a little below its own recent average and then coming
// back. The bot buys a dip and sells the bounce. It never chases a rising
// price, never holds through chop, and never risks more than a fixed slice
// of equity on one trade.
//
// Rules (all read off the closes the harness sends, nothing else):
//   - Mean: the simple average of the last 30 closes (SMA30).
//   - Entry, when flat: the latest close sits at least 25 bps below SMA30.
//     A shallow dip buys 30% of equity. A deep dip (more than 50 bps below
//     the mean) is usually a falling knife, not a bounce, so it buys only
//     the harness minimum notional: small enough to survive being wrong,
//     big enough to count as a trade.
//   - Exit, when long: sell the whole position when its value at the close
//     is at least 100 bps above its cost (take the bounce), or at least
//     12 bps below its cost (the dip was not a dip, cut it fast).
//   - Every order caps slippage at 100 bps past the close it was decided on.
//   - No order while warming up; a rejected order is simply retried on the
//     next bar while its reason still holds.
//
// Why these numbers: a full-size round trip costs about 40 bps in fees,
// slippage and pool impact on this pool, so 30% slices keep the impact leg
// near 5 bps and the round trip near 20 bps. The numbers come from a wide
// offline grid search over the published dev window. Momentum entries, EMA
// crossovers, RSI/Bollinger entries and adaptive thresholds all lost money
// there; the dip-buy pocket above was the consistent winner, and sizing
// deep dips down to the minimum kept the profit while cutting the worst
// drawdown (the hour the window fell 1%) by a third.
//
// Determinism: pure float64 arithmetic on the closes, integer math on the
// account, no clock, no environment, no randomness. The same bars always
// give the same orders.

import { BPS, runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Bars in the mean. */
const MEAN_BARS = 30;
/** Entry when the close is this far below the mean, in basis points. */
const DIP_BPS = 25;
/** A dip deeper than this buys the minimum notional only, in basis points. */
const DEEP_DIP_BPS = 50;
/** Exit with the position this far above its cost, in basis points. */
const TAKE_BPS = 100;
/** Exit with the position this far below its cost, in basis points. */
const STOP_BPS = 12;
/** A shallow dip buys this share of equity, in basis points. */
const SIZE_BPS = 3000;
/** Slippage cap on every order, in basis points past the deciding close. */
const MAX_SLIPPAGE_BPS = 100;

/** The last MEAN_BARS closes, oldest first, in the bar's own price units. */
const closes: number[] = [];
/** Running sum of `closes`, so the mean is one division. */
let closeSum = 0;

/** Push a close into the rolling window. */
function pushClose(close: number): void {
  closes.push(close);
  closeSum += close;
  if (closes.length > MEAN_BARS) closeSum -= closes.shift()!;
}

/** The mean of the window, or null before MEAN_BARS closes. */
function mean(): number | null {
  return closes.length < MEAN_BARS ? null : closeSum / MEAN_BARS;
}

/** The dip of a close below the mean, in basis points. */
function dipBps(close: number, m: number): number {
  return ((m - close) / close) * 10000;
}

await runBars({
  onBatch(state: BarsState) {
    const bar = state.latest.get(SYMBOL);
    if (bar !== undefined) pushClose(Number(bar.c));
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL);
    if (held !== undefined) {
      const value = state.value(SYMBOL, held.qty);
      // Take the bounce, or cut the dip that kept dipping. Exact integer
      // math: value/cost compared against (10000 + TAKE_BPS) / 10000 and
      // (10000 - STOP_BPS) / 10000.
      if (value * BPS >= held.cost * (BPS + BigInt(TAKE_BPS)) || value * BPS <= held.cost * (BPS - BigInt(STOP_BPS))) {
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      return [];
    }

    const m = mean();
    const close = state.close(SYMBOL);
    if (m === null || close === null) return [];
    const dip = dipBps(Number(close), m);
    if (dip < DIP_BPS) return [];

    // Shallow dip: a real slice of equity. Deep dip: the minimum notional
    // only, so a falling knife costs little and still counts as a trade.
    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    let slice: bigint;
    if (dip > DEEP_DIP_BPS) {
      slice = minNotional;
    } else {
      slice = (state.equity * BigInt(SIZE_BPS)) / BPS;
      const byWeight = state.weightRoom(SYMBOL);
      if (slice > byWeight) slice = byWeight;
    }
    if (slice > state.cash) slice = state.cash;
    if (slice < minNotional) return [];
    const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS };
    return [buy];
  },
});
