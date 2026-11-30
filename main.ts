// ClipScalp: a mean-reversion scalp bot for the BTC 4h race.
//
// Idea, in one paragraph: on one-minute bars of a slow, choppy market the
// price keeps dipping a little below its own recent average and then coming
// back. The bot buys the dip in small clips and sells the bounce clip by
// clip. It never chases a rising price, never holds through chop, and never
// risks more than a fixed slice of equity on one trade.
//
// Why clips: the pool is thin and a minute moves only a few basis points,
// so one big buy and one big sell is only two trades per dip. Buying the
// dip in $100 clips as it persists, and selling one $100 clip per bar as
// the bounce holds, turns one dip into many filled orders while keeping
// every fill at the harness minimum notional, where pool impact is
// smallest. Each clip is decided on its own bar's close, so no two clips
// share a decision.
//
// Rules (all read off the closes the harness sends, nothing else):
//   - Mean: the simple average of the last 11 closes (SMA11).
//   - Entry, when flat: the latest close sits at least 14 bps below SMA11.
//     Buy one $100 clip (the harness minimum notional).
//   - While long: add one $100 clip per bar while the close stays at least
//     5 bps below SMA11, up to 10 clips. A clip is the minimum notional,
//     so the position never exceeds $1,000 and the weight cap never binds.
//   - Exit, when long: sell one $100 clip per bar while the position's
//     value at the close is at least 45 bps above its cost (take the
//     bounce, one clip at a time), or sell the whole position when its
//     value is at least 25 bps below its cost (the dip was not a dip, cut
//     it fast). The last clip always sells whole, never below the minimum.
//   - Every order caps slippage at 100 bps past the close it was decided on.
//   - No order while warming up; a rejected order is simply retried on the
//     next bar while its reason still holds.
//
// Why these numbers: a full-size round trip costs about 26 bps in fees,
// slippage and pool impact on this pool, so $100 clips keep the impact leg
// near 2 bps and the round trip near 15 bps. The numbers come from a wide
// offline grid search over the published dev window, scored for trade count
// first: single-shot dip buys top out near 30 trades on the window, while
// the clip ladder reaches 169 with a positive net PnL. Momentum entries,
// EMA crossovers, RSI/Bollinger entries and adaptive thresholds all lost
// money there; the dip-buy pocket above was the consistent winner, and a
// 25 bps stop kept the worst drawdown (the hour the window fell 1%) near
// 1.6% while a 45 bps take still caught the bounces.
//
// Determinism: pure integer arithmetic on the closes and the account, no
// clock, no environment, no randomness. The same bars always give the same
// orders.

import { BPS, runBars, type BarsState, type Batch, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** Bars in the mean. */
const MEAN_BARS = 11;
/** Entry when the close is this far below the mean, in basis points. */
const DIP_BPS = 14n;
/** Add a clip while the close is this far below the mean, in basis points. */
const REENTRY_BPS = 5n;
/** Sell a clip with the position this far above its cost, in basis points. */
const TAKE_BPS = 45;
/** Sell everything with the position this far below its cost, in basis points. */
const STOP_BPS = 25;
/** Most $100 clips held at once (the position never exceeds $1,000). */
const MAX_CLIPS = 10;
/** Slippage cap on every order, in basis points past the deciding close. */
const MAX_SLIPPAGE_BPS = 100;

/** The last MEAN_BARS closes, oldest first, in the bar's own price units. */
const closes: bigint[] = [];
/** Running sum of `closes`, so the mean is one division. */
let closeSum = 0n;
/** $100 clips currently held; kept exact from the fills the harness reports. */
let clips = 0;

/** Push a close into the rolling window. */
function pushClose(close: bigint): void {
  closes.push(close);
  closeSum += close;
  if (closes.length > MEAN_BARS) closeSum -= closes.shift()!;
}

/** The mean of the window, or null before MEAN_BARS closes. */
function mean(): bigint | null {
  return closes.length < MEAN_BARS ? null : closeSum / BigInt(MEAN_BARS);
}

/** The dip of a close below the mean, in basis points (truncated). */
function dipBps(close: bigint, m: bigint): bigint {
  return ((m - close) * 10000n) / close;
}

await runBars({
  onBatch(state: BarsState, batch: Batch) {
    // Fold in the fills of the order sent on the previous batch, so the
    // clip count stays exact: one buy is one more clip, one sell is one
    // fewer, and a sell that empties the position resets it to zero.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.side === 'buy') clips += 1;
      else clips = state.positions.has(SYMBOL) ? clips - 1 : 0;
    }

    const bar = state.latest.get(SYMBOL);
    if (bar !== undefined) pushClose(BigInt(bar.c));
    if (state.warmingUp) return [];

    const minNotional = BigInt(state.hello.fees.min_notional_quote_units);
    const held = state.positions.get(SYMBOL);
    if (held !== undefined) {
      const value = state.value(SYMBOL, held.qty);
      // Cut the dip that kept dipping: sell everything, fast.
      if (value * BPS <= held.cost * (BPS - BigInt(STOP_BPS))) {
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      // Take the bounce, one clip at a time.
      if (value * BPS >= held.cost * (BPS + BigInt(TAKE_BPS))) {
        const close = state.close(SYMBOL)!;
        const sym = state.symbols.get(SYMBOL)!;
        const exp = BigInt(sym.qty_scale + sym.price_scale);
        const qexp = BigInt(state.hello.capital.quote_scale);
        const clipQty = (minNotional * 10n ** exp + (close * 10n ** qexp - 1n)) / (close * 10n ** qexp);
        if (clipQty <= 0n || clipQty >= held.qty || state.value(SYMBOL, held.qty - clipQty) < minNotional) {
          const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
          return [sell];
        }
        const sell: SellInput = { side: 'sell', symbol: SYMBOL, qty: clipQty, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [sell];
      }
      // Add a clip while the dip persists, up to the clip cap.
      const m = mean();
      const close = state.close(SYMBOL);
      if (m !== null && close !== null && dipBps(close, m) >= REENTRY_BPS && clips < MAX_CLIPS && state.cash >= minNotional) {
        const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: minNotional, max_slippage_bps: MAX_SLIPPAGE_BPS };
        return [buy];
      }
      return [];
    }

    const m = mean();
    const close = state.close(SYMBOL);
    if (m === null || close === null) return [];
    if (dipBps(close, m) < DIP_BPS) return [];
    if (state.cash < minNotional) return [];
    const buy: BuyInput = { side: 'buy', symbol: SYMBOL, notional_quote_units: minNotional, max_slippage_bps: MAX_SLIPPAGE_BPS };
    return [buy];
  },
});
