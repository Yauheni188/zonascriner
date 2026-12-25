import React, { useMemo, useState } from 'react';
import {
  Check,
  RefreshCw,
  ChevronDown,
  BookOpen,
  ArrowUpRight,
  ArrowDownRight,
  Brain,
} from 'lucide-react';
import type {
  AnalysisResult,
  ForceOrderEvent,
  LiquidationCluster,
  OrderBookWall,
  POIZone,
  SwingRange,
  TakerRatioPoint,
  Timeframe,
} from '../types/market.ts';
import {
  formatCompactUSD,
  formatFunding,
  formatPercent,
  formatPrice,
  formatShortTime,
  timeframeLabel,
} from '../lib/format.ts';

type InspectorTab = 'poi' | 'liquidity' | 'ai';

interface InspectorPanelProps {
  symbol: string;
  interval: Timeframe;
  currentPrice: number;
  tickSize: number;
  zones: POIZone[];
  htfZones: POIZone[];
  swingRange: SwingRange;
  highlightedZoneId: string | null;
  onSelectZone: (id: string | null) => void;
  orderBookWalls: OrderBookWall[];
  totalBidNotional: number;
  totalAskNotional: number;
  spreadPct: number;
  oiCurrentValue: number;
  oiChangePct: number;
  fundingRate: number;
  takerRatio: TakerRatioPoint[];
  liquidationClusters: LiquidationCluster[];
  symbolLiquidations: ForceOrderEvent[];
  marketLiquidations: ForceOrderEvent[];
  analysis: AnalysisResult | null;
  analysisLoading: boolean;
  analysisError: string | null;
  onRunAnalysis: (question?: string) => void;
  onOpenStrategyModal: () => void;
}

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  symbol,
  interval,
  currentPrice,
  tickSize,
  zones,
  htfZones,
  swingRange,
  highlightedZoneId,
  onSelectZone,
  orderBookWalls,
  totalBidNotional,
  totalAskNotional,
  spreadPct,
  oiCurrentValue,
  oiChangePct,
  fundingRate,
  takerRatio,
  liquidationClusters,
  symbolLiquidations,
  marketLiquidations,
  analysis,
  analysisLoading,
  analysisError,
  onRunAnalysis,
  onOpenStrategyModal,
}) => {
  const [tab, setTab] = useState<InspectorTab>('poi');
  const [liqScope, setLiqScope] = useState<'symbol' | 'market'>('market');
  const [question, setQuestion] = useState('');

  const allZones = useMemo(() => {
    const merged = [...htfZones, ...zones];
    return merged.sort((a, b) => {
      if (a.mitigated !== b.mitigated) return a.mitigated ? 1 : -1;
      if (b.score !== a.score) return b.score - a.score;
      return Math.abs(a.distancePct) - Math.abs(b.distancePct);
    });
  }, [zones, htfZones]);

  const topAskWalls = useMemo(
    () =>
      orderBookWalls
        .filter((w) => w.side === 'ask')
        .sort((a, b) => b.notional - a.notional)
        .slice(0, 5),
    [orderBookWalls]
  );

  const topBidWalls = useMemo(
    () =>
      orderBookWalls
        .filter((w) => w.side === 'bid')
        .sort((a, b) => b.notional - a.notional)
        .slice(0, 5),
    [orderBookWalls]
  );

  const latestTaker = takerRatio.at(-1);
  const totalDepth = totalBidNotional + totalAskNotional;
  const bidSharePct = totalDepth > 0 ? (totalBidNotional / totalDepth) * 100 : 50;

  const displayedLiqs = liqScope === 'symbol' ? symbolLiquidations : marketLiquidations;

  return (
    <aside className="flex flex-col h-full bg-[#10151e] border-l border-[#1e2736] min-w-0">
      {/* Tab Switcher */}
      <div className="grid grid-cols-3 border-b border-[#1e2736] shrink-0">
        {([
          ['poi', `Зоны POI (${allZones.filter((z) => !z.mitigated).length})`],
          ['liquidity', 'Ликвидность'],
          ['ai', 'ИИ-разбор'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-2 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap truncate border-b-2 ${
              tab === id
                ? 'text-white border-blue-500 bg-[#141b27]'
                : 'text-[#94a3b8] hover:text-[#e6edf3] border-transparent'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab Content */}
      <div className="flex-1 overflow-y-auto terminal-scroll">
        {/* ---- POI ZONES TAB ---- */}
        {tab === 'poi' && (
          <div className="flex flex-col h-full">
            <div className="px-3 py-2.5 border-b border-[#1e2736] flex items-center justify-between gap-2 text-[11px]">
              <div className="text-[#94a3b8]">
                <span>Фаза: </span>
                <span
                  className={
                    swingRange.zone === 'discount'
                      ? 'text-emerald-400 font-medium'
                      : swingRange.zone === 'premium'
                      ? 'text-red-400 font-medium'
                      : 'text-[#e6edf3]'
                  }
                >
                  {swingRange.zone === 'discount'
                    ? 'Discount (покупки)'
                    : swingRange.zone === 'premium'
                    ? 'Premium (продажи)'
                    : 'Равновесие'}
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenStrategyModal}
                className="flex items-center gap-1 text-blue-400 hover:text-blue-300 cursor-pointer shrink-0"
              >
                <BookOpen className="w-3 h-3" />
                <span>Стратегия</span>
              </button>
            </div>

            {allZones.length === 0 ? (
              <div className="p-6 text-center space-y-2.5">
                <p className="text-xs text-[#94a3b8] leading-relaxed">
                  Под текущие строгие фильтры зоны интереса не найдены.
                </p>
                <button
                  type="button"
                  onClick={onOpenStrategyModal}
                  className="px-3 py-1.5 text-xs font-medium bg-[#1b2434] hover:bg-[#243045] text-[#e6edf3] rounded-md cursor-pointer transition-colors"
                >
                  Ослабить фильтры
                </button>
              </div>
            ) : (
              <div className="divide-y divide-[#171e2b]">
                {allZones.map((z) => {
                  const isDemand = z.direction === 'demand';
                  const isSelected = highlightedZoneId === z.id;
                  const criteria = [
                    { ok: z.hasStructureBreak, label: z.structureBreakType || 'BOS' },
                    { ok: z.hasFVG, label: 'FVG' },
                    { ok: z.hasLiquiditySweep, label: 'Снятие' },
                    { ok: z.hasInducement, label: 'IDM' },
                    { ok: z.inOptimalRange, label: isDemand ? 'Discount' : 'Premium' },
                  ];

                  return (
                    <button
                      key={z.id}
                      type="button"
                      onClick={() => onSelectZone(isSelected ? null : z.id)}
                      className={`w-full text-left px-3 py-2.5 transition-colors cursor-pointer space-y-1.5 ${
                        isSelected ? 'bg-[#1a2436]' : 'hover:bg-[#151c27]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs min-w-0">
                          {isDemand ? (
                            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <ArrowDownRight className="w-3.5 h-3.5 text-red-400 shrink-0" />
                          )}
                          <span className={`font-semibold ${isDemand ? 'text-emerald-400' : 'text-red-400'}`}>
                            {isDemand ? 'Спрос' : 'Предложение'}
                          </span>
                          <span className="text-[#475569]">·</span>
                          <span className="text-[#cbd5e1]">{z.kind === 'OB' ? 'OB' : 'S/D'}</span>
                          <span className="text-[#475569]">·</span>
                          <span className="text-[#94a3b8]">{timeframeLabel(z.timeframe)}</span>
                        </div>
                        <span
                          className={`text-[11px] font-mono tabular-nums shrink-0 ${
                            z.mitigated ? 'text-[#64748b]' : 'text-[#e6edf3]'
                          }`}
                        >
                          {z.mitigated ? 'Тест' : `${z.score}/5`}
                        </span>
                      </div>

                      <div className="flex items-center justify-between gap-2 font-mono text-[11px] tabular-nums">
                        <span className="text-[#e6edf3]">
                          {formatPrice(z.bottom, tickSize)} – {formatPrice(z.top, tickSize)}
                        </span>
                        <span className={z.distancePct >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                          {formatPercent(z.distancePct)}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px]">
                        {criteria.map((c) => (
                          <span
                            key={c.label}
                            className={`flex items-center gap-0.5 ${
                              c.ok ? 'text-[#cbd5e1]' : 'text-[#475569] line-through'
                            }`}
                          >
                            {c.ok && <Check className="w-2.5 h-2.5 text-emerald-400" />}
                            {c.label}
                          </span>
                        ))}
                        {z.wickTrimmed && (
                          <span className="text-amber-400/80">· тень подрезана</span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ---- LIQUIDITY & LIQUIDATIONS TAB ---- */}
        {tab === 'liquidity' && (
          <div className="divide-y divide-[#1e2736]">
            {/* Key Futures Metrics */}
            <div className="p-3 grid grid-cols-2 gap-x-3 gap-y-2.5 text-xs">
              <div>
                <div className="text-[11px] text-[#64748b]">Открытый интерес</div>
                <div className="font-mono font-semibold text-[#e6edf3] tabular-nums mt-0.5">
                  {formatCompactUSD(oiCurrentValue)}
                </div>
                <div
                  className={`font-mono text-[10px] tabular-nums ${
                    oiChangePct >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {formatPercent(oiChangePct)} за период
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748b]">Фандинг</div>
                <div
                  className={`font-mono font-semibold tabular-nums mt-0.5 ${
                    fundingRate >= 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {formatFunding(fundingRate)}
                </div>
                <div className="font-mono text-[10px] text-[#64748b] tabular-nums">
                  Спред {spreadPct.toFixed(3)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748b]">Taker Buy/Sell</div>
                <div className="font-mono font-semibold text-[#e6edf3] tabular-nums mt-0.5">
                  {latestTaker ? latestTaker.buySellRatio.toFixed(2) : '—'}
                </div>
                <div className="text-[10px] text-[#64748b]">
                  {latestTaker
                    ? latestTaker.buySellRatio >= 1
                      ? 'Преобладают покупки'
                      : 'Преобладают продажи'
                    : 'Нет данных'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748b]">Дисбаланс стакана</div>
                <div className="font-mono font-semibold text-[#e6edf3] tabular-nums mt-0.5">
                  {bidSharePct.toFixed(0)}% / {(100 - bidSharePct).toFixed(0)}%
                </div>
                <div className="w-full h-1.5 bg-red-500/40 rounded-full overflow-hidden mt-1">
                  <div
                    className="h-full bg-emerald-500"
                    style={{ width: `${Math.max(4, Math.min(96, bidSharePct))}%` }}
                  />
                </div>
              </div>
            </div>

            {/* Orderbook Liquidity Walls */}
            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#e6edf3]">Крупные стены стакана</span>
                <span className="text-[10px] text-[#64748b] tabular-nums font-mono">
                  {formatCompactUSD(totalAskNotional)} / {formatCompactUSD(totalBidNotional)}
                </span>
              </div>

              <div className="space-y-1">
                {topAskWalls.map((w, i) => (
                  <div
                    key={`ask-${i}`}
                    className="relative flex items-center justify-between px-2 py-1 text-[11px] font-mono tabular-nums rounded overflow-hidden"
                  >
                    <div
                      className="absolute right-0 top-0 bottom-0 bg-red-500/18"
                      style={{ width: `${Math.max(8, w.intensity * 100)}%` }}
                    />
                    <span className="relative text-red-400">{formatPrice(w.midPrice, tickSize)}</span>
                    <span className="relative text-[#cbd5e1]">{formatCompactUSD(w.notional)}</span>
                    <span className="relative text-[#64748b] w-14 text-right">
                      {formatPercent(w.distancePct)}
                    </span>
                  </div>
                ))}
                <div className="py-1 text-center font-mono text-[11px] text-[#94a3b8] border-y border-[#1b2332] tabular-nums">
                  {formatPrice(currentPrice, tickSize)}
                </div>
                {topBidWalls.map((w, i) => (
                  <div
                    key={`bid-${i}`}
                    className="relative flex items-center justify-between px-2 py-1 text-[11px] font-mono tabular-nums rounded overflow-hidden"
                  >
                    <div
                      className="absolute right-0 top-0 bottom-0 bg-emerald-500/18"
                      style={{ width: `${Math.max(8, w.intensity * 100)}%` }}
                    />
                    <span className="relative text-emerald-400">{formatPrice(w.midPrice, tickSize)}</span>
                    <span className="relative text-[#cbd5e1]">{formatCompactUSD(w.notional)}</span>
                    <span className="relative text-[#64748b] w-14 text-right">
                      {formatPercent(w.distancePct)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {/* Estimated Liquidation Magnet Clusters */}
            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#e6edf3]">Кластеры ликвидаций</span>
                <span className="text-[10px] text-[#64748b]">10x–100x от OI</span>
              </div>
              {liquidationClusters.length === 0 ? (
                <p className="text-[11px] text-[#64748b]">Недостаточно данных для расчёта кластеров.</p>
              ) : (
                <div className="space-y-1">
                  {liquidationClusters.slice(0, 8).map((cl) => (
                    <div
                      key={cl.id}
                      className="flex items-center justify-between text-[11px] font-mono tabular-nums py-0.5"
                    >
                      <span
                        className={cl.side === 'short' ? 'text-amber-400' : 'text-sky-400'}
                      >
                        {cl.side === 'short' ? 'Short' : 'Long'} {cl.leverage}x
                      </span>
                      <span className="text-[#e6edf3]">{formatPrice(cl.midPrice, tickSize)}</span>
                      <span className="text-[#94a3b8]">{formatCompactUSD(cl.estimatedNotional)}</span>
                      <span className="text-[#64748b] w-12 text-right">
                        {formatPercent(cl.distancePct)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Live Force-Order Liquidations Feed */}
            <div className="p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#e6edf3]">Живые ликвидации</span>
                <div className="flex items-center gap-0.5 p-0.5 bg-[#0b0e14] rounded border border-[#1e2736]">
                  <button
                    type="button"
                    onClick={() => setLiqScope('market')}
                    className={`px-1.5 py-0.5 text-[10px] rounded cursor-pointer transition-colors ${
                      liqScope === 'market' ? 'bg-[#1b2434] text-white' : 'text-[#64748b]'
                    }`}
                  >
                    Рынок
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiqScope('symbol')}
                    className={`px-1.5 py-0.5 text-[10px] rounded cursor-pointer transition-colors ${
                      liqScope === 'symbol' ? 'bg-[#1b2434] text-white' : 'text-[#64748b]'
                    }`}
                  >
                    {symbol.replace('USDT', '')}
                  </button>
                </div>
              </div>

              {displayedLiqs.length === 0 ? (
                <p className="text-[11px] text-[#64748b] leading-relaxed">
                  Ожидаем новые принудительные ликвидации из потока Binance Futures (!forceOrder@arr)…
                </p>
              ) : (
                <div className="space-y-1 max-h-56 overflow-y-auto terminal-scroll">
                  {displayedLiqs.slice(0, 30).map((evt) => {
                    const isLongLiq = evt.side === 'SELL';
                    return (
                      <div
                        key={evt.id}
                        className="grid grid-cols-[1fr_72px_58px_40px] items-center text-[11px] font-mono tabular-nums py-1 border-b border-[#161e2b]"
                      >
                        <div className="truncate">
                          <span className="text-[#e6edf3]">{evt.symbol.replace('USDT', '')}</span>
                          <span className={`ml-1 text-[10px] ${isLongLiq ? 'text-red-400' : 'text-emerald-400'}`}>
                            {isLongLiq ? 'L' : 'S'}
                          </span>
                        </div>
                        <span className="text-right text-[#cbd5e1]">{formatPrice(evt.price)}</span>
                        <span
                          className={`text-right ${isLongLiq ? 'text-red-400' : 'text-emerald-400'}`}
                        >
                          {formatCompactUSD(evt.notional)}
                        </span>
                        <span className="text-right text-[#64748b] text-[10px]">
                          {formatShortTime(evt.time)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {/* ---- AI STRATEGY ANALYSIS TAB ---- */}
        {tab === 'ai' && (
          <div className="p-3 space-y-3">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#e6edf3]">
                <Brain className="w-3.5 h-3.5 text-blue-400" />
                <span>Разбор POI по стратегии</span>
              </div>
              <p className="text-[11px] text-[#94a3b8] leading-relaxed">
                Оценивает живые свечи {symbol} ({timeframeLabel(interval)}), зоны OB/S&amp;D, FVG, снятия ликвидности, IDM, стакан, OI и ликвидации по правилам из вашего PDF-документа.
              </p>
            </div>

            <div className="space-y-2">
              <textarea
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                rows={2}
                placeholder="Опционально: уточните вопрос (например, стоит ли ждать снятия IDM перед входом?)"
                className="w-full p-2 bg-[#0b0e14] border border-[#1e2736] focus:border-blue-500/60 focus:outline-none rounded-md text-xs text-[#e6edf3] placeholder:text-[#64748b] resize-none"
              />
              <button
                type="button"
                onClick={() => onRunAnalysis(question.trim() || undefined)}
                disabled={analysisLoading}
                className="w-full h-9 flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-500 disabled:bg-blue-900/50 disabled:text-blue-200/70 text-white text-xs font-medium rounded-md transition-colors cursor-pointer"
              >
                {analysisLoading ? (
                  <>
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    <span>Анализирую структуру…</span>
                  </>
                ) : (
                  <span>Запустить анализ</span>
                )}
              </button>
            </div>

            {analysisError && (
              <div className="p-2.5 rounded-md border border-red-500/30 bg-red-500/10 text-xs text-red-300 leading-relaxed">
                {analysisError}
              </div>
            )}

            {analysis && (
              <div className="space-y-3 pt-1 text-xs leading-relaxed">
                <div className="flex items-center justify-between border-b border-[#1e2736] pb-2">
                  <span className="text-[#94a3b8]">Приоритет</span>
                  <span
                    className={`font-semibold ${
                      analysis.marketBias === 'bullish'
                        ? 'text-emerald-400'
                        : analysis.marketBias === 'bearish'
                        ? 'text-red-400'
                        : 'text-[#e6edf3]'
                    }`}
                  >
                    {analysis.marketBias === 'bullish'
                      ? 'Восходящий (Лонг)'
                      : analysis.marketBias === 'bearish'
                      ? 'Нисходящий (Шорт)'
                      : 'Нейтральный'}
                  </span>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#cbd5e1]">Контекст и структура</div>
                  <p className="text-[#94a3b8]">{analysis.summary}</p>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#cbd5e1]">Ключевая зона интереса</div>
                  <p className="text-[#94a3b8]">{analysis.keyZoneSummary}</p>
                </div>

                {analysis.liquidityNotes.length > 0 && (
                  <div className="space-y-1">
                    <div className="text-[11px] font-semibold text-[#cbd5e1]">Ликвидность и ликвидации</div>
                    <ul className="space-y-1 text-[#94a3b8] list-disc pl-4">
                      {analysis.liquidityNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#cbd5e1]">Сценарий входа (Младший ТФ)</div>
                  <p className="text-[#94a3b8]">{analysis.entryPlan}</p>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#cbd5e1]">Отмена сценария</div>
                  <p className="text-[#94a3b8]">{analysis.invalidation}</p>
                </div>

                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-amber-300/90">Риски</div>
                  <p className="text-[#94a3b8]">{analysis.riskNotes}</p>
                </div>

                {analysis.thinkingSummary && (
                  <details className="border-t border-[#1e2736] pt-2">
                    <summary className="flex items-center gap-1 text-[11px] text-[#64748b] hover:text-[#cbd5e1] cursor-pointer list-none">
                      <ChevronDown className="w-3 h-3" />
                      <span>Ход рассуждений ({analysis.model})</span>
                    </summary>
                    <p className="mt-2 text-[11px] text-[#64748b] whitespace-pre-wrap leading-relaxed">
                      {analysis.thinkingSummary}
                    </p>
                  </details>
                )}

                <div className="text-[10px] text-[#475569] font-mono tabular-nums pt-1">
                  {analysis.model} · {formatShortTime(analysis.generatedAt, true)}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
