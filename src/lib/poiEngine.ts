import type {
  Candle,
  FVGZone,
  InducementShelf,
  LiquidationCluster,
  LiquiditySweep,
  POIZone,
  StructureBreak,
  SwingRange,
  Timeframe,
} from '../types/market.ts';

interface SwingPoint {
  index: number;
  time: number;
  price: number;
  type: 'high' | 'low';
}

export interface StrategyAnalysisOutput {
  zones: POIZone[];
  fvgs: FVGZone[];
  structureBreaks: StructureBreak[];
  sweeps: LiquiditySweep[];
  inducements: InducementShelf[];
  swingRange: SwingRange;
}

function computeATR(candles: Candle[], period = 14): number[] {
  const atr: number[] = new Array(candles.length).fill(0);
  if (candles.length === 0) return atr;
  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    const prevClose = i > 0 ? candles[i - 1].close : c.open;
    const tr = Math.max(
      c.high - c.low,
      Math.abs(c.high - prevClose),
      Math.abs(c.low - prevClose)
    );
    if (i < period) {
      sum += tr;
      atr[i] = sum / (i + 1);
    } else {
      atr[i] = (atr[i - 1] * (period - 1) + tr) / period;
    }
  }
  return atr;
}

function detectSwings(candles: Candle[], left = 3, right = 3): SwingPoint[] {
  const swings: SwingPoint[] = [];
  for (let i = left; i < candles.length - right; i++) {
    const c = candles[i];
    let isHigh = true;
    let isLow = true;
    for (let j = i - left; j <= i + right; j++) {
      if (j === i) continue;
      if (candles[j].high >= c.high) isHigh = false;
      if (candles[j].low <= c.low) isLow = false;
    }
    if (isHigh) {
      swings.push({ index: i, time: c.time, price: c.high, type: 'high' });
    }
    if (isLow) {
      swings.push({ index: i, time: c.time, price: c.low, type: 'low' });
    }
  }
  return swings.sort((a, b) => a.index - b.index);
}

function detectFVGs(candles: Candle[], atr: number[], timeframe: Timeframe): FVGZone[] {
  const fvgs: FVGZone[] = [];
  for (let i = 2; i < candles.length; i++) {
    const prev = candles[i - 2];
    const mid = candles[i - 1];
    const curr = candles[i];
    const localAtr = atr[i - 1] || mid.high - mid.low || 1;
    const minGap = localAtr * 0.16;

    // Bullish FVG: gap between prev.high and curr.low
    if (curr.low - prev.high >= minGap && mid.close > mid.open) {
      let mitigated = false;
      let mitigatedIndex: number | null = null;
      for (let k = i + 1; k < candles.length; k++) {
        if (candles[k].low <= curr.low && candles[k].low <= (prev.high + curr.low) / 2) {
          mitigated = true;
          mitigatedIndex = k;
          break;
        }
      }
      fvgs.push({
        id: `fvg-b-${timeframe}-${mid.time}`,
        direction: 'bullish',
        top: curr.low,
        bottom: prev.high,
        startTime: mid.time,
        startIndex: i - 1,
        mitigated,
        mitigatedIndex,
      });
    }

    // Bearish FVG: gap between curr.high and prev.low
    if (prev.low - curr.high >= minGap && mid.close < mid.open) {
      let mitigated = false;
      let mitigatedIndex: number | null = null;
      for (let k = i + 1; k < candles.length; k++) {
        if (candles[k].high >= curr.high && candles[k].high >= (prev.low + curr.high) / 2) {
          mitigated = true;
          mitigatedIndex = k;
          break;
        }
      }
      fvgs.push({
        id: `fvg-s-${timeframe}-${mid.time}`,
        direction: 'bearish',
        top: prev.low,
        bottom: curr.high,
        startTime: mid.time,
        startIndex: i - 1,
        mitigated,
        mitigatedIndex,
      });
    }
  }
  return fvgs;
}

function detectEqualLevels(candles: Candle[], swings: SwingPoint[]): InducementShelf[] {
  const shelves: InducementShelf[] = [];
  const tolPct = 0.0022; // 0.22% equal-high/low liquidity tolerance

  const lows = swings.filter((s) => s.type === 'low');
  for (let i = 0; i < lows.length - 1; i++) {
    const a = lows[i];
    for (let j = i + 1; j < lows.length && j <= i + 4; j++) {
      const b = lows[j];
      if (b.index - a.index < 4 || b.index - a.index > 45) continue;
      const diffPct = Math.abs(b.price - a.price) / a.price;
      if (diffPct <= tolPct) {
        const level = Math.min(a.price, b.price);
        let swept = false;
        for (let k = b.index + 1; k < candles.length; k++) {
          if (candles[k].low < level) {
            swept = true;
            break;
          }
        }
        shelves.push({
          id: `idm-eql-${a.time}-${b.time}`,
          kind: 'EQL',
          direction: 'bullish',
          price: level,
          firstIndex: a.index,
          secondIndex: b.index,
          firstTime: a.time,
          secondTime: b.time,
          swept,
        });
        break;
      }
    }
  }

  const highs = swings.filter((s) => s.type === 'high');
  for (let i = 0; i < highs.length - 1; i++) {
    const a = highs[i];
    for (let j = i + 1; j < highs.length && j <= i + 4; j++) {
      const b = highs[j];
      if (b.index - a.index < 4 || b.index - a.index > 45) continue;
      const diffPct = Math.abs(b.price - a.price) / a.price;
      if (diffPct <= tolPct) {
        const level = Math.max(a.price, b.price);
        let swept = false;
        for (let k = b.index + 1; k < candles.length; k++) {
          if (candles[k].high > level) {
            swept = true;
            break;
          }
        }
        shelves.push({
          id: `idm-eqh-${a.time}-${b.time}`,
          kind: 'EQH',
          direction: 'bearish',
          price: level,
          firstIndex: a.index,
          secondIndex: b.index,
          firstTime: a.time,
          secondTime: b.time,
          swept,
        });
        break;
      }
    }
  }

  return shelves;
}

function detectLiquiditySweeps(candles: Candle[], swings: SwingPoint[]): LiquiditySweep[] {
  const sweeps: LiquiditySweep[] = [];
  const usedSwingTimes = new Set<number>();

  for (let sIdx = 0; sIdx < swings.length; sIdx++) {
    const sw = swings[sIdx];
    if (usedSwingTimes.has(sw.time)) continue;

    // Look ahead up to 40 candles for a false break (sweep) & sharp rejection close back inside
    const limit = Math.min(candles.length, sw.index + 45);
    for (let i = sw.index + 3; i < limit; i++) {
      const c = candles[i];
      if (sw.type === 'low') {
        if (c.low < sw.price && c.close > sw.price) {
          usedSwingTimes.add(sw.time);
          sweeps.push({
            id: `sweep-l-${sw.time}-${c.time}`,
            direction: 'bullish',
            sweptLevel: sw.price,
            extremePrice: c.low,
            time: c.time,
            index: i,
            sourceTime: sw.time,
          });
          break;
        }
        if (c.close < sw.price) break; // genuine breakdown, not a sweep
      } else {
        if (c.high > sw.price && c.close < sw.price) {
          usedSwingTimes.add(sw.time);
          sweeps.push({
            id: `sweep-h-${sw.time}-${c.time}`,
            direction: 'bearish',
            sweptLevel: sw.price,
            extremePrice: c.high,
            time: c.time,
            index: i,
            sourceTime: sw.time,
          });
          break;
        }
        if (c.close > sw.price) break; // genuine breakout, not a sweep
      }
    }
  }
  return sweeps;
}

export function analyzeMarketStructure(
  candles: Candle[],
  timeframe: Timeframe,
  source: 'LTF' | 'HTF',
  trimLongWicks = true
): StrategyAnalysisOutput {
  if (candles.length < 30) {
    const lastPrice = candles.at(-1)?.close ?? 0;
    return {
      zones: [],
      fvgs: [],
      structureBreaks: [],
      sweeps: [],
      inducements: [],
      swingRange: {
        high: lastPrice,
        low: lastPrice,
        equilibrium: lastPrice,
        currentPositionPct: 50,
        zone: 'equilibrium',
        trend: 'range',
      },
    };
  }

  const atr = computeATR(candles, 14);
  const swings = detectSwings(candles, source === 'HTF' ? 3 : 3, source === 'HTF' ? 2 : 3);
  const fvgs = detectFVGs(candles, atr, timeframe);
  const sweeps = detectLiquiditySweeps(candles, swings);
  const inducements = detectEqualLevels(candles, swings);

  // Active Premium/Discount swing range from last ~90 bars
  const rangeWindow = candles.slice(Math.max(0, candles.length - 95));
  const rangeHigh = Math.max(...rangeWindow.map((c) => c.high));
  const rangeLow = Math.min(...rangeWindow.map((c) => c.low));
  const equilibrium = (rangeHigh + rangeLow) / 2;
  const lastClose = candles[candles.length - 1].close;
  const rangeSpan = Math.max(rangeHigh - rangeLow, lastClose * 0.0001);
  const currentPositionPct = Math.min(100, Math.max(0, ((lastClose - rangeLow) / rangeSpan) * 100));
  const rangeZone: 'discount' | 'premium' | 'equilibrium' =
    currentPositionPct < 47 ? 'discount' : currentPositionPct > 53 ? 'premium' : 'equilibrium';

  // Walk candles chronologically to detect BOS / CHoCH
  const structureBreaks: StructureBreak[] = [];
  let activeHigh: SwingPoint | null = null;
  let activeLow: SwingPoint | null = null;
  let trend: 'bullish' | 'bearish' | 'range' = 'range';
  let swingPtr = 0;

  for (let i = 0; i < candles.length; i++) {
    while (swingPtr < swings.length && swings[swingPtr].index + 2 <= i) {
      const s = swings[swingPtr];
      if (s.type === 'high') activeHigh = s;
      else activeLow = s;
      swingPtr++;
    }

    const c = candles[i];
    if (activeHigh && c.close > activeHigh.price) {
      const breakType = trend === 'bearish' ? 'CHoCH' : 'BOS';
      structureBreaks.push({
        id: `sb-b-${timeframe}-${activeHigh.time}-${c.time}`,
        type: breakType,
        direction: 'bullish',
        level: activeHigh.price,
        fromTime: activeHigh.time,
        toTime: c.time,
        fromIndex: activeHigh.index,
        toIndex: i,
      });
      trend = 'bullish';
      activeHigh = null;
    } else if (activeLow && c.close < activeLow.price) {
      const breakType = trend === 'bullish' ? 'CHoCH' : 'BOS';
      structureBreaks.push({
        id: `sb-s-${timeframe}-${activeLow.time}-${c.time}`,
        type: breakType,
        direction: 'bearish',
        level: activeLow.price,
        fromTime: activeLow.time,
        toTime: c.time,
        fromIndex: activeLow.index,
        toIndex: i,
      });
      trend = 'bearish';
      activeLow = null;
    }
  }

  // Build POI zones anchored on structure breaks (high-conviction impulses per PDF rule 1)
  const zones: POIZone[] = [];
  const seenOrigins = new Set<string>();

  const buildZoneAtBreak = (sb: StructureBreak) => {
    const searchStart = Math.max(2, sb.fromIndex);
    const searchEnd = sb.toIndex - 1;
    if (searchEnd <= searchStart) return;

    const isBull = sb.direction === 'bullish';

    // Find extreme turning point between swing source and break candle
    let extremeIdx = searchStart;
    for (let k = searchStart; k <= searchEnd; k++) {
      if (isBull) {
        if (candles[k].low < candles[extremeIdx].low) extremeIdx = k;
      } else {
        if (candles[k].high > candles[extremeIdx].high) extremeIdx = k;
      }
    }

    // Check impulse displacement strength
    const impulseDist = isBull
      ? candles[sb.toIndex].high - candles[extremeIdx].low
      : candles[extremeIdx].high - candles[sb.toIndex].low;
    const baseAtr = atr[extremeIdx] || 1;
    if (impulseDist < baseAtr * 1.45) return;

    // Look for Order Block (last opposite candle around extreme) or Supply/Demand Base (1-3 narrow candles)
    let obIdx = extremeIdx;
    for (let k = Math.min(sb.toIndex - 1, extremeIdx + 3); k >= Math.max(0, extremeIdx - 2); k--) {
      const c = candles[k];
      if (isBull && c.close < c.open) {
        obIdx = k;
        break;
      }
      if (!isBull && c.close > c.open) {
        obIdx = k;
        break;
      }
    }

    // Detect if there is a tight 2-3 candle consolidation (Supply/Demand base)
    let narrowCount = 0;
    let baseStart = obIdx;
    let baseEnd = obIdx;
    for (let k = Math.max(0, obIdx - 2); k <= Math.min(sb.toIndex - 1, obIdx + 1); k++) {
      const r = candles[k].high - candles[k].low;
      if (r <= (atr[k] || baseAtr) * 0.92) {
        narrowCount++;
        if (narrowCount === 1) baseStart = k;
        baseEnd = k;
      }
    }

    const kind: 'OB' | 'SD' = narrowCount >= 2 ? 'SD' : 'OB';
    const originCandle = candles[obIdx];
    const dedupKey = `${source}-${timeframe}-${isBull ? 'D' : 'S'}-${obIdx}`;
    if (seenOrigins.has(dedupKey)) return;
    seenOrigins.add(dedupKey);

    let top = originCandle.high;
    let bottom = originCandle.low;
    let wickTrimmed = false;

    if (kind === 'SD') {
      const baseSlice = candles.slice(baseStart, baseEnd + 1);
      if (isBull) {
        // Demand: proximal = nearest body top, distal = lowest wick
        top = Math.max(...baseSlice.map((c) => Math.max(c.open, c.close)));
        bottom = Math.min(...baseSlice.map((c) => c.low));
      } else {
        // Supply: proximal = nearest body bottom, distal = highest wick
        bottom = Math.min(...baseSlice.map((c) => Math.min(c.open, c.close)));
        top = Math.max(...baseSlice.map((c) => c.high));
      }
    } else if (trimLongWicks) {
      // PDF rule 2: trim overly long opposite wick closer to candle body
      const fullRange = Math.max(originCandle.high - originCandle.low, lastClose * 0.00001);
      const bodyHigh = Math.max(originCandle.open, originCandle.close);
      const bodyLow = Math.min(originCandle.open, originCandle.close);
      if (isBull) {
        const lowerWick = bodyLow - originCandle.low;
        if (lowerWick / fullRange > 0.55) {
          bottom = bodyLow - lowerWick * 0.45;
          wickTrimmed = true;
        }
      } else {
        const upperWick = originCandle.high - bodyHigh;
        if (upperWick / fullRange > 0.55) {
          top = bodyHigh + upperWick * 0.45;
          wickTrimmed = true;
        }
      }
    }

    if (top <= bottom) return;

    const proximal = isBull ? top : bottom;
    const distal = isBull ? bottom : top;

    // Check FVG created in the impulse leg leaving this zone
    const matchedFvg = fvgs.find(
      (f) =>
        f.direction === (isBull ? 'bullish' : 'bearish') &&
        f.startIndex >= obIdx &&
        f.startIndex <= sb.toIndex + 2
    );

    // Check Liquidity Sweep right before/at base
    const hasLiquiditySweep = sweeps.some(
      (sw) =>
        sw.direction === (isBull ? 'bullish' : 'bearish') &&
        sw.index >= obIdx - 5 &&
        sw.index <= obIdx + 2
    );

    // Check Inducement (EQL above Demand or EQH below Supply)
    const matchedIdm = inducements.find((idm) => {
      if (idm.direction !== (isBull ? 'bullish' : 'bearish')) return false;
      if (idm.secondIndex < obIdx) return false;
      if (isBull) return idm.price > top && (idm.price - top) / top <= 0.04;
      return idm.price < bottom && (bottom - idm.price) / bottom <= 0.04;
    });

    // Check Unmitigated / Mitigated lifecycle after impulse moves away
    let mitigated = false;
    let mitigatedIndex: number | null = null;
    let mitigatedTime: number | null = null;
    const checkFrom = Math.max(sb.toIndex + 1, obIdx + 2);
    for (let k = checkFrom; k < candles.length; k++) {
      const ck = candles[k];
      if (isBull && ck.low <= top) {
        mitigated = true;
        mitigatedIndex = k;
        mitigatedTime = ck.time;
        break;
      }
      if (!isBull && ck.high >= bottom) {
        mitigated = true;
        mitigatedIndex = k;
        mitigatedTime = ck.time;
        break;
      }
    }

    const midZone = (top + bottom) / 2;
    const inOptimalRange = isBull ? midZone <= equilibrium : midZone >= equilibrium;

    let score = 1; // Has BOS/CHoCH structure break
    if (matchedFvg) score++;
    if (hasLiquiditySweep) score++;
    if (matchedIdm) score++;
    if (inOptimalRange) score++;

    const strength: 'high' | 'medium' | 'basic' =
      score >= 4 ? 'high' : score >= 3 ? 'medium' : 'basic';

    const distancePct = lastClose > 0 ? ((proximal - lastClose) / lastClose) * 100 : 0;

    zones.push({
      id: `poi-${source}-${timeframe}-${isBull ? 'dem' : 'sup'}-${originCandle.time}`,
      timeframe,
      source,
      kind,
      direction: isBull ? 'demand' : 'supply',
      proximal,
      distal,
      top,
      bottom,
      originTime: originCandle.time,
      originIndex: obIdx,
      impulseTime: candles[sb.toIndex].time,
      mitigated,
      mitigatedIndex,
      mitigatedTime,
      wickTrimmed,
      hasStructureBreak: true,
      structureBreakType: sb.type,
      hasFVG: Boolean(matchedFvg),
      fvgTop: matchedFvg?.top ?? null,
      fvgBottom: matchedFvg?.bottom ?? null,
      hasLiquiditySweep,
      hasInducement: Boolean(matchedIdm),
      inducementPrice: matchedIdm?.price ?? null,
      inOptimalRange,
      score,
      strength,
      distancePct,
      baseCandleCount: kind === 'SD' ? baseEnd - baseStart + 1 : 1,
    });
  };

  for (const sb of structureBreaks) {
    buildZoneAtBreak(sb);
  }

  // Keep most relevant recent zones sorted cleanly (fresh first, then closest to price)
  const sortedZones = zones
    .sort((a, b) => {
      if (a.mitigated !== b.mitigated) return a.mitigated ? 1 : -1;
      if (b.score !== a.score) return b.score - a.score;
      return Math.abs(a.distancePct) - Math.abs(b.distancePct);
    })
    .slice(0, source === 'HTF' ? 6 : 16);

  return {
    zones: sortedZones,
    fvgs: fvgs.slice(-24),
    structureBreaks: structureBreaks.slice(-18),
    sweeps: sweeps.slice(-18),
    inducements: inducements.slice(-14),
    swingRange: {
      high: rangeHigh,
      low: rangeLow,
      equilibrium,
      currentPositionPct,
      zone: rangeZone,
      trend,
    },
  };
}

/**
 * Estimates leveraged liquidation magnet pools from volume-weighted swing pivots
 * scaled by real Binance Open Interest notional value.
 */
export function computeLiquidationClusters(
  candles: Candle[],
  openInterestValue: number,
  currentPrice: number
): LiquidationCluster[] {
  if (candles.length < 20 || currentPrice <= 0) return [];
  const swings = detectSwings(candles.slice(-160), 3, 3);
  const baseCandles = candles.slice(-160);
  const oiBasis = openInterestValue > 0 ? openInterestValue : currentPrice * 10000;

  const tiers: Array<{ lev: 10 | 25 | 50 | 100; offset: number; weight: number }> = [
    { lev: 100, offset: 0.0085, weight: 0.24 },
    { lev: 50, offset: 0.0185, weight: 0.34 },
    { lev: 25, offset: 0.038, weight: 0.26 },
    { lev: 10, offset: 0.092, weight: 0.16 },
  ];

  const bandStep = currentPrice * 0.0035;
  const buckets = new Map<
    string,
    { side: 'long' | 'short'; leverage: 10 | 25 | 50 | 100; mid: number; notional: number }
  >();

  // Weight each swing by volume at that pivot region
  const avgVol =
    baseCandles.reduce((sum, c) => sum + c.quoteVolume, 0) / Math.max(baseCandles.length, 1);

  for (const sw of swings.slice(-24)) {
    const vol = baseCandles[sw.index]?.quoteVolume || avgVol;
    const relWeight = Math.min(2.5, Math.max(0.4, vol / Math.max(avgVol, 1)));

    for (const tier of tiers) {
      if (sw.type === 'low') {
        const liqPrice = sw.price * (1 - tier.offset);
        if (liqPrice >= currentPrice * 0.999) continue;
        if (liqPrice < currentPrice * 0.8) continue;
        const bin = Math.round(liqPrice / bandStep) * bandStep;
        const key = `L-${bin.toFixed(6)}`;
        const prev = buckets.get(key);
        const add = oiBasis * 0.018 * tier.weight * relWeight;
        buckets.set(key, {
          side: 'long',
          leverage: !prev || prev.notional < add ? tier.lev : prev.leverage,
          mid: bin,
          notional: (prev?.notional ?? 0) + add,
        });
      } else {
        const liqPrice = sw.price * (1 + tier.offset);
        if (liqPrice <= currentPrice * 1.001) continue;
        if (liqPrice > currentPrice * 1.2) continue;
        const bin = Math.round(liqPrice / bandStep) * bandStep;
        const key = `S-${bin.toFixed(6)}`;
        const prev = buckets.get(key);
        const add = oiBasis * 0.018 * tier.weight * relWeight;
        buckets.set(key, {
          side: 'short',
          leverage: !prev || prev.notional < add ? tier.lev : prev.leverage,
          mid: bin,
          notional: (prev?.notional ?? 0) + add,
        });
      }
    }
  }

  const list = Array.from(buckets.values());
  const maxVal = Math.max(...list.map((b) => b.notional), 1);

  return list
    .map((b, i) => ({
      id: `liq-cl-${b.side}-${i}-${b.mid.toFixed(4)}`,
      side: b.side,
      leverage: b.leverage,
      priceStart: b.mid - bandStep * 0.45,
      priceEnd: b.mid + bandStep * 0.45,
      midPrice: b.mid,
      estimatedNotional: b.notional,
      intensity: Math.min(1, b.notional / maxVal),
      distancePct: ((b.mid - currentPrice) / currentPrice) * 100,
    }))
    .sort((a, b) => b.estimatedNotional - a.estimatedNotional)
    .slice(0, 22);
}
