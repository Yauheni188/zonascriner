import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  RefreshCw,
  Layers,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  Candle,
  ForceOrderEvent,
  FVGZone,
  IndicatorToggles,
  InducementShelf,
  LiquidationCluster,
  LiquiditySweep,
  OrderBookWall,
  POIZone,
  StructureBreak,
  SwingRange,
  Timeframe,
} from '../types/market.ts';
import {
  formatCompactBase,
  formatCompactUSD,
  formatPrice,
  formatShortTime,
  timeframeLabel,
} from '../lib/format.ts';

interface TradingChartProps {
  symbol: string;
  interval: Timeframe;
  onIntervalChange: (tf: Timeframe) => void;
  candles: Candle[];
  tickSize: number;
  zones: POIZone[];
  htfZones: POIZone[];
  fvgs: FVGZone[];
  structureBreaks: StructureBreak[];
  sweeps: LiquiditySweep[];
  inducements: InducementShelf[];
  swingRange: SwingRange;
  orderBookWalls: OrderBookWall[];
  liquidationClusters: LiquidationCluster[];
  liquidations: ForceOrderEvent[];
  toggles: IndicatorToggles;
  onToggleIndicator: (key: keyof IndicatorToggles) => void;
  highlightedZoneId: string | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenStrategyModal: () => void;
  freshPoiCount: number;
}

const TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];

const INDICATOR_ITEMS: Array<{ key: keyof IndicatorToggles; label: string }> = [
  { key: 'poi', label: 'POI зоны' },
  { key: 'mtf', label: 'Старший ТФ' },
  { key: 'fvg', label: 'FVG' },
  { key: 'structure', label: 'BOS/CHoCH' },
  { key: 'sweepsAndIdm', label: 'Снятия/IDM' },
  { key: 'premiumDiscount', label: 'Prem/Disc' },
  { key: 'orderbookHeatmap', label: 'Ликвидность' },
  { key: 'liquidations', label: 'Ликвидации' },
  { key: 'volume', label: 'Объём' },
  { key: 'cvd', label: 'CVD' },
];

export const TradingChart: React.FC<TradingChartProps> = ({
  symbol,
  interval,
  onIntervalChange,
  candles,
  tickSize,
  zones,
  htfZones,
  fvgs,
  structureBreaks,
  sweeps,
  inducements,
  swingRange,
  orderBookWalls,
  liquidationClusters,
  liquidations,
  toggles,
  onToggleIndicator,
  highlightedZoneId,
  loading,
  error,
  onRefresh,
  onOpenStrategyModal,
  freshPoiCount,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState({ width: 800, height: 520 });
  const [visibleCount, setVisibleCount] = useState(110);
  const [rightOffset, setRightOffset] = useState(12); // blank bars to the right for projections
  const [priceZoom, setPriceZoom] = useState(1); // 1 = auto-fit
  const [priceOffsetRatio, setPriceOffsetRatio] = useState(0); // vertical shift as fraction of span
  const [isDragging, setIsDragging] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);

  const dragRef = useRef<{
    active: boolean;
    mode: 'pan' | 'price';
    startX: number;
    startY: number;
    startOffset: number;
    startPriceOffsetRatio: number;
    startZoom: number;
  }>({
    active: false,
    mode: 'pan',
    startX: 0,
    startY: 0,
    startOffset: 12,
    startPriceOffsetRatio: 0,
    startZoom: 1,
  });

  // Reset viewport gently on symbol or interval change
  useEffect(() => {
    setRightOffset(12);
    setVisibleCount(110);
    setPriceZoom(1);
    setPriceOffsetRatio(0);
    setHoverIdx(null);
  }, [symbol, interval]);

  // Center chart slightly if user selects a POI zone in the inspector
  useEffect(() => {
    if (!highlightedZoneId || candles.length === 0) return;
    const z = [...zones, ...htfZones].find((item) => item.id === highlightedZoneId);
    if (!z || z.source === 'HTF') return;
    const barsFromEnd = candles.length - z.originIndex;
    if (barsFromEnd > visibleCount - 10) {
      setVisibleCount(Math.min(candles.length, Math.max(110, barsFromEnd + 24)));
    }
    setRightOffset(12);
    setPriceZoom(1);
    setPriceOffsetRatio(0);
  }, [highlightedZoneId, zones, htfZones, candles.length, visibleCount]);

  // Observe container resize for crisp high-DPI Canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 50 && h > 50) {
          setSize({ width: w, height: h });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const resetView = useCallback(() => {
    setVisibleCount(110);
    setRightOffset(12);
    setPriceZoom(1);
    setPriceOffsetRatio(0);
  }, []);

  // Precompute cumulative volume delta across candles
  const cvdSeries = useMemo(() => {
    const arr: number[] = [];
    let running = 0;
    for (const c of candles) {
      running += c.delta;
      arr.push(running);
    }
    return arr;
  }, [candles]);

  // Draw chart on Canvas2D
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = size.width;
    const H = size.height;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background
    ctx.fillStyle = '#0b0e14';
    ctx.fillRect(0, 0, W, H);

    if (candles.length === 0) return;

    const rightAxisW = 78;
    const bottomAxisH = 26;
    const plotW = Math.max(100, W - rightAxisW);
    const totalPlotH = H - bottomAxisH;
    const cvdPaneH = toggles.cvd ? Math.max(76, Math.round(totalPlotH * 0.2)) : 0;
    const pricePaneH = Math.max(180, totalPlotH - cvdPaneH);
    const priceTop = 10;
    const priceBottom = pricePaneH - 8;
    const pricePlotH = priceBottom - priceTop;

    // Visible candle window
    const clampedVisible = Math.max(24, Math.min(candles.length, visibleCount));
    const endVirtual = candles.length + rightOffset;
    const startVirtual = endVirtual - clampedVisible;
    const barW = plotW / clampedVisible;
    const candleBodyW = Math.max(2, Math.min(14, barW * 0.68));

    const indexToX = (idx: number) => (idx - startVirtual + 0.5) * barW;

    const visStart = Math.max(0, Math.floor(startVirtual));
    const visEnd = Math.min(candles.length - 1, Math.ceil(endVirtual));

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;
    let minCvd = Infinity;
    let maxCvd = -Infinity;

    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      if (!c) continue;
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (c.volume > maxVol) maxVol = c.volume;
      const cvd = cvdSeries[i] ?? 0;
      if (cvd < minCvd) minCvd = cvd;
      if (cvd > maxCvd) maxCvd = cvd;
    }

    // Expand Y range slightly and apply vertical pan offset
    const lastPrice = candles[candles.length - 1].close;
    const baseSpan = Math.max(maxP - minP, lastPrice * 0.002);
    const halfSpan = (baseSpan * 0.56) / Math.max(0.25, Math.min(4, priceZoom));
    const fullSpan = halfSpan * 2;
    const midP = (maxP + minP) / 2 + priceOffsetRatio * fullSpan;
    const pMax = midP + halfSpan;
    const pMin = midP - halfSpan;
    const pRange = Math.max(pMax - pMin, lastPrice * 0.0005);

    const priceToY = (p: number) => priceTop + ((pMax - p) / pRange) * pricePlotH;
    const yToPrice = (y: number) => pMax - ((y - priceTop) / pricePlotH) * pRange;

    // 1. Subtle Grid Lines
    ctx.strokeStyle = 'rgba(30, 39, 54, 0.55)';
    ctx.lineWidth = 1;
    const hLines = 6;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let i = 0; i <= hLines; i++) {
      const y = priceTop + (pricePlotH * i) / hLines;
      const priceVal = yToPrice(y);
      ctx.beginPath();
      ctx.moveTo(0, Math.round(y) + 0.5);
      ctx.lineTo(plotW, Math.round(y) + 0.5);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(formatPrice(priceVal, tickSize), plotW + 6, y);
    }

    // Vertical time grid
    const vStep = Math.max(1, Math.floor(clampedVisible / 8));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = Math.ceil(startVirtual / vStep) * vStep; i <= visEnd; i += vStep) {
      if (i < 0 || i >= candles.length) continue;
      const x = Math.round(indexToX(i)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H - bottomAxisH);
      ctx.stroke();

      const includeDate = interval === '4h' || interval === '1d' || interval === '1h';
      ctx.fillStyle = '#64748b';
      ctx.fillText(formatShortTime(candles[i].time, includeDate), x, H - bottomAxisH + 6);
    }

    // Clip main price pane
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, pricePaneH);
    ctx.clip();

    // 2. Premium / Discount / Equilibrium Zones
    if (toggles.premiumDiscount && swingRange.high > swingRange.low) {
      const eqY = priceToY(swingRange.equilibrium);
      const hiY = Math.max(priceTop, priceToY(swingRange.high));
      const loY = Math.min(priceBottom, priceToY(swingRange.low));

      if (eqY > hiY) {
        ctx.fillStyle = 'rgba(239, 68, 68, 0.035)';
        ctx.fillRect(0, hiY, plotW, eqY - hiY);
      }
      if (loY > eqY) {
        ctx.fillStyle = 'rgba(16, 185, 129, 0.035)';
        ctx.fillRect(0, eqY, plotW, loY - eqY);
      }

      if (eqY >= priceTop && eqY <= priceBottom) {
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(eqY) + 0.5);
        ctx.lineTo(plotW, Math.round(eqY) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#94a3b8';
        ctx.font = '10px "Manrope", sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('Equilibrium 50%', 8, eqY - 3);
        ctx.restore();
      }
    }

    // 3. Orderbook Liquidity Heatmap Overlay (Binance Depth Walls)
    if (toggles.orderbookHeatmap && orderBookWalls.length > 0) {
      for (const wall of orderBookWalls) {
        if (wall.intensity < 0.14) continue;
        const yTop = priceToY(wall.priceEnd);
        const yBot = priceToY(wall.priceStart);
        if (yBot < priceTop - 4 || yTop > priceBottom + 4) continue;
        const h = Math.max(2, yBot - yTop);
        const alpha = 0.04 + wall.intensity * 0.18;

        ctx.fillStyle =
          wall.side === 'bid'
            ? `rgba(20, 184, 166, ${alpha.toFixed(3)})`
            : `rgba(244, 63, 94, ${alpha.toFixed(3)})`;
        ctx.fillRect(0, yTop, plotW, h);

        // Strong liquidity wall bar anchored to right edge
        const barLen = Math.min(plotW * 0.24, 18 + wall.intensity * 130);
        ctx.fillStyle =
          wall.side === 'bid'
            ? `rgba(20, 184, 166, ${(0.18 + wall.intensity * 0.45).toFixed(3)})`
            : `rgba(244, 63, 94, ${(0.18 + wall.intensity * 0.45).toFixed(3)})`;
        ctx.fillRect(plotW - barLen, yTop, barLen, h);

        if (wall.intensity >= 0.58 && h >= 4) {
          ctx.fillStyle = wall.side === 'bid' ? '#5eead4' : '#fda4af';
          ctx.font = '9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            `${formatCompactUSD(wall.notional)}`,
            plotW - barLen - 4,
            yTop + h / 2
          );
        }
      }
    }

    // 4. Estimated Liquidation Leverage Clusters (10x–100x OI pools)
    if (toggles.liquidations && liquidationClusters.length > 0) {
      for (const cl of liquidationClusters) {
        if (cl.intensity < 0.2) continue;
        const yTop = priceToY(cl.priceEnd);
        const yBot = priceToY(cl.priceStart);
        if (yBot < priceTop || yTop > priceBottom) continue;
        const h = Math.max(3, yBot - yTop);
        const alpha = 0.08 + cl.intensity * 0.22;

        ctx.fillStyle =
          cl.side === 'short'
            ? `rgba(245, 158, 11, ${alpha.toFixed(3)})`
            : `rgba(56, 189, 248, ${alpha.toFixed(3)})`;
        ctx.fillRect(plotW * 0.35, yTop, plotW * 0.65, h);

        if (cl.intensity >= 0.48) {
          ctx.fillStyle = cl.side === 'short' ? '#fbbf24' : '#7dd3fc';
          ctx.font = '9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            `Liq ${cl.side === 'short' ? 'Short' : 'Long'} ${cl.leverage}x · ${formatCompactUSD(cl.estimatedNotional)}`,
            plotW * 0.35 + 6,
            yTop + h / 2
          );
        }
      }
    }

    // 5. FVG (Fair Value Gaps / Imbalances)
    if (toggles.fvg) {
      for (const f of fvgs) {
        if (f.mitigated && f.mitigatedIndex !== null && f.mitigatedIndex < visStart) continue;
        const x1 = Math.max(0, indexToX(f.startIndex));
        const endIdx = f.mitigated && f.mitigatedIndex !== null ? f.mitigatedIndex : candles.length + rightOffset;
        const x2 = Math.min(plotW, indexToX(endIdx));
        if (x2 <= x1) continue;
        const yTop = priceToY(f.top);
        const yBot = priceToY(f.bottom);
        if (yBot < priceTop || yTop > priceBottom) continue;

        ctx.fillStyle =
          f.direction === 'bullish'
            ? f.mitigated
              ? 'rgba(16, 185, 129, 0.04)'
              : 'rgba(16, 185, 129, 0.11)'
            : f.mitigated
            ? 'rgba(239, 68, 68, 0.04)'
            : 'rgba(239, 68, 68, 0.11)';
        ctx.fillRect(x1, yTop, x2 - x1, Math.max(2, yBot - yTop));

        if (!f.mitigated && yBot - yTop >= 9 && x2 - x1 >= 34) {
          ctx.fillStyle = f.direction === 'bullish' ? 'rgba(110, 231, 183, 0.7)' : 'rgba(252, 165, 165, 0.7)';
          ctx.font = '9px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText('FVG', x1 + 4, (yTop + yBot) / 2);
        }
      }
    }

    // 7. POI Zones (HTF first behind, then LTF)
    const drawZone = (z: POIZone, isHTF: boolean) => {
      const isHighlighted = highlightedZoneId === z.id;
      const startX = isHTF ? Math.max(plotW * 0.12, 0) : Math.max(0, indexToX(z.originIndex));
      const endX = z.mitigated && z.mitigatedIndex !== null && !isHTF
        ? Math.min(plotW, indexToX(z.mitigatedIndex))
        : plotW;
      if (endX <= startX) return;

      const yTop = priceToY(z.top);
      const yBot = priceToY(z.bottom);
      if (yBot < priceTop - 2 || yTop > priceBottom + 2) return;
      const h = Math.max(4, yBot - yTop);
      const isDemand = z.direction === 'demand';

      let fillAlpha = isHTF ? 0.09 : z.mitigated ? 0.05 : z.strength === 'high' ? 0.2 : 0.14;
      if (isHighlighted) fillAlpha = 0.3;

      ctx.fillStyle = isDemand
        ? `rgba(16, 185, 129, ${fillAlpha.toFixed(2)})`
        : `rgba(239, 68, 68, ${fillAlpha.toFixed(2)})`;
      ctx.fillRect(startX, yTop, endX - startX, h);

      ctx.save();
      ctx.strokeStyle = isDemand
        ? isHighlighted
          ? 'rgba(52, 211, 153, 0.95)'
          : z.mitigated
          ? 'rgba(16, 185, 129, 0.3)'
          : 'rgba(16, 185, 129, 0.72)'
        : isHighlighted
        ? 'rgba(248, 113, 113, 0.95)'
        : z.mitigated
        ? 'rgba(239, 68, 68, 0.3)'
        : 'rgba(239, 68, 68, 0.72)';
      ctx.lineWidth = isHighlighted ? 1.5 : 1;
      if (z.mitigated || isHTF) ctx.setLineDash(isHTF ? [5, 3] : [3, 3]);
      ctx.strokeRect(startX + 0.5, yTop + 0.5, endX - startX - 1, h - 1);
      ctx.restore();

      // Label inside zone
      if (h >= 12 && endX - startX >= 52) {
        const tagParts: string[] = [];
        if (isHTF) tagParts.push(timeframeLabel(z.timeframe));
        tagParts.push(z.kind === 'OB' ? 'OB' : 'S/D');
        tagParts.push(isDemand ? 'Спрос' : 'Предл.');
        if (z.mitigated) tagParts.push('(тест)');
        else if (z.hasFVG) tagParts.push('+FVG');
        if (z.hasLiquiditySweep) tagParts.push('+Swp');

        ctx.fillStyle = isDemand ? '#6ee7b7' : '#fca5a5';
        ctx.font = `${isHighlighted ? '600 ' : ''}10px "Manrope", sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagParts.join(' '), startX + 6, yTop + h / 2);
      }
    };

    if (toggles.mtf && htfZones.length > 0) {
      for (const hz of htfZones) drawZone(hz, true);
    }
    if (toggles.poi && zones.length > 0) {
      for (const z of zones) drawZone(z, false);
    }

    // 8. Market Structure Breaks (BOS / CHoCH)
    if (toggles.structure) {
      ctx.save();
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const sb of structureBreaks) {
        if (sb.toIndex < visStart - 10) continue;
        const x1 = Math.max(0, indexToX(sb.fromIndex));
        const x2 = Math.min(plotW, indexToX(sb.toIndex));
        const y = Math.round(priceToY(sb.level)) + 0.5;
        if (y < priceTop || y > priceBottom || x2 <= x1 + 4) continue;

        ctx.strokeStyle = sb.direction === 'bullish' ? 'rgba(52, 211, 153, 0.72)' : 'rgba(248, 113, 113, 0.72)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();

        ctx.fillStyle = sb.direction === 'bullish' ? '#34d399' : '#f87171';
        ctx.textBaseline = sb.direction === 'bullish' ? 'bottom' : 'top';
        ctx.fillText(sb.type, (x1 + x2) / 2, sb.direction === 'bullish' ? y - 2 : y + 2);
      }
      ctx.restore();
    }

    // 9. Inducement (EQH / EQL) & Liquidity Sweeps
    if (toggles.sweepsAndIdm) {
      ctx.save();
      for (const idm of inducements) {
        if (idm.secondIndex < visStart - 5) continue;
        const x1 = Math.max(0, indexToX(idm.firstIndex));
        const x2 = Math.min(plotW, indexToX(idm.secondIndex) + 12);
        const y = Math.round(priceToY(idm.price)) + 0.5;
        if (y < priceTop || y > priceBottom) continue;

        ctx.strokeStyle = idm.swept ? 'rgba(245, 158, 11, 0.35)' : 'rgba(245, 158, 11, 0.85)';
        ctx.setLineDash([2, 2]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();

        ctx.fillStyle = idm.swept ? 'rgba(251, 191, 36, 0.5)' : '#fbbf24';
        ctx.font = '9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = idm.kind === 'EQH' ? 'bottom' : 'top';
        ctx.fillText(
          idm.swept ? `${idm.kind}✓` : `IDM ${idm.kind}`,
          (x1 + x2) / 2,
          idm.kind === 'EQH' ? y - 3 : y + 3
        );
      }
      ctx.setLineDash([]);

      for (const sw of sweeps) {
        if (sw.index < visStart || sw.index > visEnd) continue;
        const x = indexToX(sw.index);
        const y = priceToY(sw.extremePrice) + (sw.direction === 'bullish' ? 11 : -11);
        if (y < priceTop - 8 || y > priceBottom + 8) continue;

        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = '9px "Manrope", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = sw.direction === 'bullish' ? 'top' : 'bottom';
        ctx.fillText('Swp', x, sw.direction === 'bullish' ? y + 4 : y - 4);
      }
      ctx.restore();
    }

    // 9b. Volume Overlay directly on main price chart (bottom 22%, behind candlesticks)
    if (toggles.volume && maxVol > 0) {
      const volOverlayMaxH = Math.max(36, Math.round(pricePaneH * 0.22));
      const volBaseY = pricePaneH;
      for (let i = visStart; i <= visEnd; i++) {
        const c = candles[i];
        if (!c) continue;
        const x = indexToX(i);
        const h = (c.volume / maxVol) * volOverlayMaxH;
        const isBull = c.close >= c.open;
        ctx.fillStyle = isBull ? 'rgba(16, 185, 129, 0.24)' : 'rgba(239, 68, 68, 0.24)';
        ctx.fillRect(x - candleBodyW / 2, volBaseY - h, candleBodyW, h);
      }

      const hoveredVol =
        hoverIdx !== null && candles[hoverIdx]
          ? candles[hoverIdx].volume
          : candles[candles.length - 1]?.volume ?? 0;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.font = '10px "Manrope", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`Объём · ${formatCompactBase(hoveredVol)}`, 8, pricePaneH - 4);
    }

    // 10. Candlesticks
    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      if (!c) continue;
      const x = indexToX(i);
      const isBull = c.close >= c.open;
      const color = isBull ? '#10b981' : '#ef4444';

      const yHigh = priceToY(c.high);
      const yLow = priceToY(c.low);
      const yOpen = priceToY(c.open);
      const yClose = priceToY(c.close);

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(x) + 0.5, yHigh);
      ctx.lineTo(Math.round(x) + 0.5, yLow);
      ctx.stroke();

      // Body
      const bodyTop = Math.min(yOpen, yClose);
      const bodyH = Math.max(1.5, Math.abs(yClose - yOpen));
      ctx.fillStyle = color;
      ctx.fillRect(x - candleBodyW / 2, bodyTop, candleBodyW, bodyH);
    }

    // 11. Live Force-Order Liquidation Bubbles on Chart
    if (toggles.liquidations && liquidations.length > 0 && candles.length >= 2) {
      const stepMs = candles[1].time - candles[0].time || 60000;
      for (const evt of liquidations) {
        const approxIdx = (evt.time - candles[0].time) / stepMs;
        if (approxIdx < visStart - 1 || approxIdx > visEnd + 1) continue;
        const x = indexToX(approxIdx);
        const y = priceToY(evt.price);
        if (y < priceTop || y > priceBottom) continue;

        const r = Math.min(11, Math.max(3.5, Math.log10(Math.max(100, evt.notional)) * 1.4));
        const isLongLiq = evt.side === 'SELL';
        ctx.fillStyle = isLongLiq ? 'rgba(239, 68, 68, 0.72)' : 'rgba(16, 185, 129, 0.72)';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // 12. Current Price Dashed Line
    const lastY = Math.round(priceToY(lastPrice)) + 0.5;
    const lastIsBull = candles[candles.length - 1].close >= candles[candles.length - 1].open;
    if (lastY >= priceTop && lastY <= priceBottom) {
      ctx.save();
      ctx.strokeStyle = lastIsBull ? 'rgba(16, 185, 129, 0.7)' : 'rgba(239, 68, 68, 0.7)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, lastY);
      ctx.lineTo(plotW, lastY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // end price pane clip

    // Current Price Tag on Right Axis
    if (lastY >= priceTop - 10 && lastY <= priceBottom + 10) {
      ctx.fillStyle = lastIsBull ? '#10b981' : '#ef4444';
      ctx.fillRect(plotW + 1, lastY - 10, rightAxisW - 2, 20);
      ctx.fillStyle = '#07120e';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatPrice(lastPrice, tickSize), plotW + 6, lastY);
    }

    // 13. CVD (Cumulative Volume Delta) Sub-Pane (independent)
    if (toggles.cvd && cvdPaneH > 0) {
      const cvdPaneTop = pricePaneH;
      const cvdTop = cvdPaneTop + 14;
      const cvdBottom = cvdPaneTop + cvdPaneH - 6;
      const cvdH = Math.max(20, cvdBottom - cvdTop);

      ctx.strokeStyle = '#1e2736';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(cvdPaneTop) + 0.5);
      ctx.lineTo(W, Math.round(cvdPaneTop) + 0.5);
      ctx.stroke();

      const safeMinCvd = Number.isFinite(minCvd) ? minCvd : 0;
      const safeMaxCvd = Number.isFinite(maxCvd) ? maxCvd : 1;
      const cvdRange = Math.max(safeMaxCvd - safeMinCvd, 1e-9);
      const cvdToY = (v: number) => cvdBottom - ((v - safeMinCvd) / cvdRange) * cvdH;

      // Subtle zero baseline if visible inside CVD window
      if (safeMinCvd <= 0 && safeMaxCvd >= 0) {
        const zeroY = Math.round(cvdToY(0)) + 0.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, zeroY);
        ctx.lineTo(plotW, zeroY);
        ctx.stroke();
        ctx.restore();
      }

      // Build CVD path
      const points: Array<{ x: number; y: number }> = [];
      for (let i = visStart; i <= visEnd; i++) {
        const cvd = cvdSeries[i];
        if (cvd === undefined) continue;
        points.push({ x: indexToX(i), y: cvdToY(cvd) });
      }

      if (points.length >= 2) {
        // Soft translucent fill under CVD line
        const grad = ctx.createLinearGradient(0, cvdTop, 0, cvdBottom);
        grad.addColorStop(0, 'rgba(59, 130, 246, 0.24)');
        grad.addColorStop(1, 'rgba(59, 130, 246, 0.02)');
        ctx.beginPath();
        ctx.moveTo(points[0].x, cvdBottom);
        for (const p of points) ctx.lineTo(p.x, p.y);
        ctx.lineTo(points[points.length - 1].x, cvdBottom);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp CVD line
        ctx.beginPath();
        ctx.strokeStyle = '#60a5fa';
        ctx.lineWidth = 1.6;
        points.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
      }

      // Active & last CVD readouts
      const lastCvd = cvdSeries[candles.length - 1] ?? 0;
      const activeCvd = hoverIdx !== null && cvdSeries[hoverIdx] !== undefined ? cvdSeries[hoverIdx] : lastCvd;
      const activeDelta = hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx].delta : candles[candles.length - 1]?.delta ?? 0;

      ctx.font = '10px "Manrope", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('CVD (кумулятивная дельта)', 8, cvdPaneTop + 3);

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = activeCvd >= 0 ? '#60a5fa' : '#f87171';
      ctx.fillText(
        `${activeCvd >= 0 ? '+' : ''}${formatCompactBase(activeCvd)} (Δ ${activeDelta >= 0 ? '+' : ''}${formatCompactBase(activeDelta)})`,
        162,
        cvdPaneTop + 3
      );

      // Right-axis min/max & current CVD tag
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(formatCompactBase(safeMaxCvd), plotW + 6, cvdTop - 4);
      ctx.textBaseline = 'bottom';
      ctx.fillText(formatCompactBase(safeMinCvd), plotW + 6, cvdBottom + 2);

      const lastCvdY = Math.max(cvdTop, Math.min(cvdBottom, cvdToY(lastCvd)));
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(plotW + 1, lastCvdY - 8, rightAxisW - 2, 16);
      ctx.fillStyle = '#eff6ff';
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatCompactBase(lastCvd), plotW + 5, lastCvdY);
    }

    // 14. Borders separating axes
    ctx.strokeStyle = '#1e2736';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, H - bottomAxisH);
    ctx.moveTo(0, H - bottomAxisH + 0.5);
    ctx.lineTo(W, H - bottomAxisH + 0.5);
    ctx.stroke();

    // 15. Crosshair
    if (hoverPos && hoverPos.x >= 0 && hoverPos.x <= plotW && hoverPos.y >= 0 && hoverPos.y <= H - bottomAxisH) {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(hoverPos.x) + 0.5, 0);
      ctx.lineTo(Math.round(hoverPos.x) + 0.5, H - bottomAxisH);
      ctx.moveTo(0, Math.round(hoverPos.y) + 0.5);
      ctx.lineTo(plotW, Math.round(hoverPos.y) + 0.5);
      ctx.stroke();
      ctx.restore();

      if (hoverPos.y <= pricePaneH) {
        const hp = yToPrice(hoverPos.y);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(plotW + 1, hoverPos.y - 10, rightAxisW - 2, 20);
        ctx.fillStyle = '#e6edf3';
        ctx.font = '11px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatPrice(hp, tickSize), plotW + 6, hoverPos.y);
      }
    }
  }, [
    size,
    candles,
    visibleCount,
    rightOffset,
    priceZoom,
    priceOffsetRatio,
    tickSize,
    zones,
    htfZones,
    fvgs,
    structureBreaks,
    sweeps,
    inducements,
    swingRange,
    orderBookWalls,
    liquidationClusters,
    liquidations,
    toggles,
    highlightedZoneId,
    cvdSeries,
    hoverPos,
    hoverIdx,
    interval,
  ]);

  // Pointer interactions (pan, price zoom, wheel zoom)
  const getPlotMetrics = useCallback(() => {
    const rightAxisW = 78;
    const plotW = Math.max(100, size.width - rightAxisW);
    const clampedVisible = Math.max(24, Math.min(candles.length || 110, visibleCount));
    const endVirtual = candles.length + rightOffset;
    const startVirtual = endVirtual - clampedVisible;
    const barW = plotW / clampedVisible;
    return { plotW, rightAxisW, clampedVisible, startVirtual, barW };
  }, [size.width, candles.length, visibleCount, rightOffset]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { plotW } = getPlotMetrics();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    setIsDragging(true);
    dragRef.current = {
      active: true,
      mode: x > plotW ? 'price' : 'pan',
      startX: x,
      startY: y,
      startOffset: rightOffset,
      startPriceOffsetRatio: priceOffsetRatio,
      startZoom: priceZoom,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { plotW, startVirtual, barW } = getPlotMetrics();

    if (dragRef.current.active) {
      if (dragRef.current.mode === 'pan') {
        // Inverted cursor pan:
        // drag left (dx < 0) -> chart moves right
        // drag right (dx > 0) -> chart moves left
        const dx = x - dragRef.current.startX;
        const deltaBars = Math.round(dx / Math.max(barW, 1));
        const nextOffset = Math.max(
          -candles.length + 25,
          Math.min(40, dragRef.current.startOffset + deltaBars)
        );
        setRightOffset(nextOffset);

        // drag up (dy < 0) -> price window moves down (decrease priceOffsetRatio -> lower pMin/pMax)
        // drag down (dy > 0) -> price window moves up (increase priceOffsetRatio -> higher pMin/pMax)
        const bottomAxisH = 26;
        const totalPlotH = size.height - bottomAxisH;
        const cvdPaneH = toggles.cvd ? Math.max(76, Math.round(totalPlotH * 0.2)) : 0;
        const pricePaneH = Math.max(180, totalPlotH - cvdPaneH);
        const pricePlotH = Math.max(100, pricePaneH - 18);
        const dy = y - dragRef.current.startY;
        const nextPriceOffsetRatio = Math.max(
          -4,
          Math.min(4, dragRef.current.startPriceOffsetRatio + dy / pricePlotH)
        );
        setPriceOffsetRatio(nextPriceOffsetRatio);
      } else {
        const dy = y - dragRef.current.startY;
        const nextZoom = Math.max(0.35, Math.min(3.5, dragRef.current.startZoom * (1 - dy * 0.004)));
        setPriceZoom(nextZoom);
      }
    }

    setHoverPos({ x, y });
    if (x >= 0 && x <= plotW && candles.length > 0) {
      const idx = Math.floor(startVirtual + x / barW);
      if (idx >= 0 && idx < candles.length) {
        setHoverIdx(idx);
      } else {
        setHoverIdx(null);
      }
    } else {
      setHoverIdx(null);
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    dragRef.current.active = false;
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (candles.length === 0) return;
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    setVisibleCount((prev) => Math.max(24, Math.min(candles.length, Math.round(prev * factor))));
  };

  const activeCandle =
    hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx] : candles[candles.length - 1];

  return (
    <section className="flex flex-col h-full min-w-0 bg-[#0b0e14]">
      {/* Toolbar: Timeframes + Indicator Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#1e2736] bg-[#10151e] shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <div className="flex items-center gap-0.5 p-0.5 bg-[#0b0e14] rounded-md border border-[#1e2736]">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onIntervalChange(tf)}
                className={`px-2.5 py-1 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  interval === tf
                    ? 'bg-blue-600 text-white'
                    : 'text-[#94a3b8] hover:text-[#e6edf3]'
                }`}
              >
                {timeframeLabel(tf)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenStrategyModal}
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#e6edf3] bg-[#151c27] hover:bg-[#1e293b] border border-[#253144] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" />
            <span>Правила POI</span>
            <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
              {freshPoiCount}
            </span>
          </button>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto max-w-full">
          <Layers className="w-3.5 h-3.5 text-[#64748b] shrink-0 mr-0.5 hidden sm:block" />
          {INDICATOR_ITEMS.map((item) => {
            const active = toggles[item.key];
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onToggleIndicator(item.key)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                  active
                    ? 'bg-[#1b273a] border-blue-500/40 text-blue-200'
                    : 'bg-transparent border-transparent text-[#64748b] hover:text-[#cbd5e1]'
                }`}
              >
                {item.label}
              </button>
            );
          })}

          <div className="w-px h-4 bg-[#1e2736] mx-1 shrink-0" />
          <button
            type="button"
            onClick={resetView}
            title="Сбросить масштаб"
            className="p-1.5 text-[#94a3b8] hover:text-white rounded hover:bg-[#1b2434] transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="Обновить данные"
            className="p-1.5 text-[#94a3b8] hover:text-white rounded hover:bg-[#1b2434] transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* OHLC Readout Line + Market Phase */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[#161e2b] bg-[#0b0e14] text-[11px] shrink-0">
        {activeCandle ? (
          <div className="flex items-center gap-3 flex-wrap font-mono tabular-nums">
            <span className="text-[#94a3b8]">
              {symbol} · {timeframeLabel(interval)}
            </span>
            <span>
              <span className="text-[#64748b]">O </span>
              <span className="text-[#e6edf3]">{formatPrice(activeCandle.open, tickSize)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">H </span>
              <span className="text-[#e6edf3]">{formatPrice(activeCandle.high, tickSize)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">L </span>
              <span className="text-[#e6edf3]">{formatPrice(activeCandle.low, tickSize)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">C </span>
              <span className={activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-red-400'}>
                {formatPrice(activeCandle.close, tickSize)}
              </span>
            </span>
            <span>
              <span className="text-[#64748b]">V </span>
              <span className="text-[#cbd5e1]">{formatCompactBase(activeCandle.volume)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">Δ </span>
              <span className={activeCandle.delta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {activeCandle.delta >= 0 ? '+' : ''}
                {formatCompactBase(activeCandle.delta)}
              </span>
            </span>
          </div>
        ) : (
          <span className="text-[#64748b]">Загрузка свечей…</span>
        )}

        <div className="flex items-center gap-2 text-[11px] text-[#94a3b8]">
          <span>
            Тренд:{' '}
            <span
              className={
                swingRange.trend === 'bullish'
                  ? 'text-emerald-400 font-medium'
                  : swingRange.trend === 'bearish'
                  ? 'text-red-400 font-medium'
                  : 'text-[#cbd5e1]'
              }
            >
              {swingRange.trend === 'bullish'
                ? 'Восходящий'
                : swingRange.trend === 'bearish'
                ? 'Нисходящий'
                : 'Флэт'}
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Зона:{' '}
            <span
              className={
                swingRange.zone === 'discount'
                  ? 'text-emerald-400 font-medium'
                  : swingRange.zone === 'premium'
                  ? 'text-red-400 font-medium'
                  : 'text-[#cbd5e1]'
              }
            >
              {swingRange.zone === 'discount'
                ? 'Discount'
                : swingRange.zone === 'premium'
                ? 'Premium'
                : 'Equilibrium'}{' '}
              ({swingRange.currentPositionPct.toFixed(0)}%)
            </span>
          </span>
        </div>
      </div>

      {/* Canvas Container */}
      <div
        ref={containerRef}
        className={`relative flex-1 min-h-[380px] lg:min-h-0 overflow-hidden select-none ${
          isDragging ? 'cursor-grabbing' : 'cursor-crosshair'
        }`}
      >
        <canvas
          ref={canvasRef}
          style={{ width: size.width, height: size.height, display: 'block', touchAction: 'none' }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => {
            if (!dragRef.current.active) {
              setHoverPos(null);
              setHoverIdx(null);
            }
          }}
          onWheel={handleWheel}
          onDoubleClick={resetView}
        />

        {loading && candles.length === 0 && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#0b0e14]/80">
            <div className="flex items-center gap-2.5 text-sm text-[#94a3b8]">
              <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
              <span>Загрузка графика {symbol}…</span>
            </div>
          </div>
        )}

        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#0b0e14]/90 p-6 text-center space-y-3">
            <p className="text-sm text-red-400 max-w-md">{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="px-4 py-2 text-xs font-medium bg-[#1b2434] hover:bg-[#243045] text-white rounded-md cursor-pointer transition-colors"
            >
              Повторить загрузку
            </button>
          </div>
        )}

        {/* Quiet Legend Overlay */}
        <div className="absolute top-2 left-2.5 pointer-events-none flex flex-wrap items-center gap-3 text-[10px] text-[#94a3b8]/90 bg-[#0b0e14]/75 px-2 py-1 rounded">
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2 rounded-xs bg-emerald-500/40 border border-emerald-400/70 inline-block" />
            Спрос (OB / S&amp;D)
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2.5 h-2 rounded-xs bg-red-500/40 border border-red-400/70 inline-block" />
            Предложение
          </span>
          {toggles.orderbookHeatmap && (
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-1.5 bg-teal-400/60 inline-block" />
              Стакан (Bids/Asks)
            </span>
          )}
          {toggles.liquidations && (
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-1.5 bg-amber-400/70 inline-block" />
              Ликвидации (10x–100x / Live)
            </span>
          )}
        </div>
      </div>
    </section>
  );
};
