// Solana 1H press-pyramid paper bot (agent-fun/bars-replay/v1).
//
// Lessons applied (make.fun trading finals): press-add / pyramid into
// positions that are already winning instead of locking a defensive
// half at the first green print; harvest only late and in high
// tranches (52% / 63% / 72% of what remains at +3% / +5.5% / +9%
// unrealised); keep the buyer gate loose so momentum entries are not
// missed; churn dips inside an uptrend in small hourly tranches.
// No 40%-at-+50% lock, no 60-buyer style gate, no half-lock.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

// Strategy constants (variant A: aggressive press-pyramid).
const GATE = -0.002; // loose buyer gate on the blended momentum score
const TOPN = 5;
const WEIGHTS = [0.25, 0.25, 0.22, 0.18, 0.14];
const EXP_MIN = 0.20, EXP_MAX = 0.98;
const CRASH6 = -0.01, CRASH_EXP = 0.35;
const STOP = -0.04;
const EXIT_SCORE = -0.008, EXIT_FRAC = 0.72;
const TRAIL_PEAK = 0.012, TRAIL_GIVE = 0.010;
const HARVEST: Array<[number, number]> = [[0.09, 0.72], [0.055, 0.63], [0.03, 0.52]];
const TRIM_BAND = 0.06;
const INIT = 0.08, PRESS = 0.05, ADD_WIN = 0.02, DIP = 0.04;
const PRESS_UN = 0.005;
const DIP3 = -0.005, DIP24 = -0.01;
const MAX_SLIPPAGE_BPS = 600;
const MOM = [0.20, 0.32, 0.28, 0.20]; // 3h / 6h / 12h / 24h weights

const history = new Map<string, number[]>();
const peakUnrealised = new Map<string, number>();
const harvested = new Map<string, Set<number>>();

function ret(symbol: string, hours: number): number {
  const closes = history.get(symbol) ?? [];
  if (closes.length < 2) return 0;
  const h = Math.min(hours, closes.length - 1);
  return closes[closes.length - 1] / closes[closes.length - 1 - h] - 1;
}

function emaGap(symbol: string, span = 12): number {
  const closes = history.get(symbol) ?? [];
  if (closes.length === 0) return 0;
  const k = 2 / (span + 1);
  let ema = closes[0];
  for (const price of closes.slice(-48)) ema = price * k + ema * (1 - k);
  return closes[closes.length - 1] / ema - 1;
}

function score(symbol: string): number {
  return MOM[0] * ret(symbol, 3) + MOM[1] * ret(symbol, 6)
    + MOM[2] * ret(symbol, 12) + MOM[3] * ret(symbol, 24)
    + 0.25 * emaGap(symbol);
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const closes = history.get(bar.symbol) ?? [];
      closes.push(Number(bar.c));
      history.set(bar.symbol, closes);
    }
    if (state.warmingUp || state.equity <= 0n) return [];
    const symbols = state.hello.symbols.map((s) => s.symbol)
      .filter((s) => state.close(s) !== null);
    if (symbols.length === 0) return [];
    const equity = Number(state.equity);
    const scores = new Map(symbols.map((s) => [s, score(s)]));
    const ranked = [...symbols].sort((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0));
    const breadth = symbols.filter((s) => ret(s, 24) > 0).length / symbols.length;
    let exposure = EXP_MIN + (EXP_MAX - EXP_MIN) * breadth;
    if (median(symbols.map((s) => ret(s, 6))) < CRASH6) exposure = Math.min(exposure, CRASH_EXP);
    const top = ranked.filter((s) => (scores.get(s) ?? -1) > GATE).slice(0, TOPN);
    const weights = WEIGHTS.slice(0, top.length);
    const totalW = weights.reduce((a, b) => a + b, 0) || 1;
    const target = new Map(top.map((s, i) => [s, (exposure * weights[i]) / totalW]));
    const minNotional = Number(state.hello.fees.min_notional_quote_units);
    const orders: OrderInput[] = [];
    const selling = new Set<string>();

    // Sells: stop, momentum exit, trailing give-back, late high-tranche harvest.
    for (const [symbol, holding] of state.positions) {
      const value = Number(state.value(symbol, holding.qty));
      const cost = Number(holding.cost);
      if (value <= 0 || cost <= 0) continue;
      const unrealised = value / cost - 1;
      peakUnrealised.set(symbol, Math.max(peakUnrealised.get(symbol) ?? unrealised, unrealised));
      const done = harvested.get(symbol) ?? new Set<number>();
      harvested.set(symbol, done);
      let frac: number | null = null;
      if (unrealised <= STOP) frac = 1.0;
      else if (!target.has(symbol) && (scores.get(symbol) ?? -1) < EXIT_SCORE) frac = EXIT_FRAC;
      else if ((peakUnrealised.get(symbol) ?? 0) > TRAIL_PEAK
        && unrealised < (peakUnrealised.get(symbol) ?? 0) - TRAIL_GIVE) frac = 0.72;
      else {
        for (const [level, tranche] of HARVEST) {
          if (unrealised >= level && !done.has(level)) { frac = tranche; done.add(level); break; }
        }
        if (frac === null && target.has(symbol)
          && value / equity > (target.get(symbol) ?? 0) + TRIM_BAND) {
          frac = Math.min(0.63, (value - (target.get(symbol) ?? 0) * equity) / value);
        }
      }
      if (frac !== null && frac > 0) {
        const qty = (holding.qty * BigInt(Math.round(frac * 10000))) / 10000n;
        if (qty > 0n && Number(state.value(symbol, qty)) >= minNotional) {
          orders.push({ side: 'sell', symbol, qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
          selling.add(symbol);
          if (frac >= 1.0) { peakUnrealised.delete(symbol); harvested.delete(symbol); }
        }
      }
    }

    // Buys: loose-gate entry, press-add winners, dip churn inside an uptrend.
    let cashLeft = Number((state.cash * 98n) / 100n);
    for (const symbol of top) {
      if (selling.has(symbol) || orders.length >= 16) continue;
      const holding = state.positions.get(symbol);
      const value = holding ? Number(state.value(symbol, holding.qty)) : 0;
      const want = (target.get(symbol) ?? 0) * equity - value;
      if (want < minNotional) continue;
      let tranche = 0;
      if (!holding || holding.cost <= 0n) {
        tranche = Math.min(want, INIT * equity);
      } else {
        const unrealised = value / Number(holding.cost) - 1;
        if (unrealised > PRESS_UN && (scores.get(symbol) ?? 0) > 0) tranche = Math.min(want, PRESS * equity);
        else if (ret(symbol, 3) < DIP3 && ret(symbol, 24) > DIP24) tranche = Math.min(want, DIP * equity);
        else if (unrealised > 0) tranche = Math.min(want, ADD_WIN * equity);
      }
      const amount = Math.floor(Math.min(tranche, cashLeft, Number(state.weightRoom(symbol))));
      if (amount >= Math.max(minNotional, 25_000_000)) {
        orders.push({ side: 'buy', symbol, notional_quote_units: BigInt(amount), max_slippage_bps: MAX_SLIPPAGE_BPS });
        cashLeft -= amount;
      }
    }
    return orders.slice(0, 16);
  },
});
