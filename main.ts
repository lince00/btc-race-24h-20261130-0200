// Dip-buy swing bot for btc-race-24h-20261130-0200 (own work, not a baseline copy).
//
// Idea: the 24h dev window is 1,440 one-minute CBBTC bars ($59,200 -> $59,291,
// range $58,282-$60,859). Trend and mean-reversion baselines bleed on chop
// (fees + whipsaw); the only thing that wins on a window like this is buying
// a real pullback and holding it through the recovery.
//   - Entry: close at least 1.2% below the highest close of the previous 25 bars.
//     Full cash, one position, long only.
//   - Exit: the whole position once it is worth 3% over its cost. No other exit:
//     no stop (the dip can extend a little before it turns), no trailing stop
//     (it sells the recovery early). The final flatten closes anything left.
//   - Warm-up bars feed history but never trade. No clock, no environment, no
//     randomness: the same bars give the same orders, run after run.
//
// Parameters chosen from an offline sweep of ~1,100 dip-buy variants on this
// dev window (exact-fill simulator, verified against grade-local): the top is
// a broad plateau, not a knife edge — 24 variants score >= +$25 and 52 score
// >= +$20 (lb 15-30, dip 0.010-0.014, tp 1.03-1.035). This point sits in
// the middle of that plateau. On dev it buys the big dip at bar ~638
// (~$58,740) and sells on the recovery at bar ~1229 (~$60,509): 2 trades.
//
// Dev-window practice (grade-local, this kit — see submit-notes):
//   net PnL +$29.31, 2 filled orders, max drawdown 1.00% — beats every house
//   baseline (best: hold-cash $0.00; buy-and-hold -$2.77; momentum -$3.26;
//   adx-momentum -$22.29; rsi-bollinger -$48.08; ema-cross -$86.30).
// Honest caveat: this is a low-frequency swing bot (2 orders on dev). The
// race guardrail here is only >=1 trade + max drawdown <=25%, so it passes
// the guardrail if it trades at all on the race window — unlike the 4h race,
// where 20 trades were required and this design could not qualify.

import { BPS, runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

/** Pullback depth that triggers a buy, vs the highest close of the previous bars. */
const LOOKBACK_BARS = 25;
const DIP = 0.012;
/** Take profit: sell the whole position once it is worth this much over its cost. */
const TAKE_PROFIT_NUM = 103n;
const TAKE_PROFIT_DEN = 100n;
const MAX_SLIPPAGE_BPS = 100;

/** Closes seen per symbol, oldest first (warm-up bars included). */
const closes = new Map<string, number[]>();

await runBars({
  onBatch(state: BarsState, batch) {
    for (const bar of batch.bars) {
      const arr = closes.get(bar.symbol) ?? [];
      arr.push(Number(bar.c));
      closes.set(bar.symbol, arr);
    }
    if (state.warmingUp) return [];
    const { caps, fees } = state.hello;
    const orders: (BuyInput | SellInput)[] = [];
    for (const { symbol } of state.hello.symbols) {
      const held = state.positions.get(symbol);
      if (held !== undefined) {
        const value = state.value(symbol, held.qty);
        if (value * TAKE_PROFIT_DEN >= held.cost * TAKE_PROFIT_NUM) {
          orders.push({ side: 'sell', symbol, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
        continue;
      }
      const hist = closes.get(symbol) ?? [];
      if (hist.length < LOOKBACK_BARS + 1) continue;
      const prev = hist.slice(-LOOKBACK_BARS - 1, -1);
      const high = Math.max(...prev);
      const close = Number(state.close(symbol));
      if (close <= high * (1 - DIP)) {
        const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
        const slice = state.cash < byWeight ? state.cash : byWeight;
        if (slice > 0n && slice >= BigInt(fees.min_notional_quote_units)) {
          orders.push({ side: 'buy', symbol, notional_quote_units: slice, max_slippage_bps: MAX_SLIPPAGE_BPS });
        }
      }
    }
    return orders.slice(0, caps.max_orders_per_bar);
  },
});
