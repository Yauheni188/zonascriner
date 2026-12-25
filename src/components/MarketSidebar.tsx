import React, { useMemo, useState } from 'react';
import { Search, Star, ArrowUpDown, X } from 'lucide-react';
import type {
  CryptoFilter,
  MarketCategory,
  MarketTicker,
  TradFiSubType,
} from '../types/market.ts';
import {
  formatCompactUSD,
  formatFunding,
  formatPercent,
  formatPrice,
  underlyingTypeLabel,
} from '../lib/format.ts';

type SortKey = 'symbol' | 'lastPrice' | 'priceChangePercent' | 'quoteVolume';

interface MarketSidebarProps {
  markets: MarketTicker[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  favorites: string[];
  onToggleFavorite: (symbol: string) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  counts: { crypto: number; tradfi: number };
  onCloseMobile?: () => void;
}

export const MarketSidebar: React.FC<MarketSidebarProps> = ({
  markets,
  selectedSymbol,
  onSelectSymbol,
  favorites,
  onToggleFavorite,
  loading,
  error,
  onRetry,
  counts,
  onCloseMobile,
}) => {
  const [category, setCategory] = useState<MarketCategory>('crypto');
  const [tradfiSub, setTradfiSub] = useState<TradFiSubType>('all');
  const [cryptoFilter, setCryptoFilter] = useState<CryptoFilter>('all');
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('quoteVolume');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const favSet = useMemo(() => new Set(favorites), [favorites]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'symbol' ? 'asc' : 'desc');
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    let list = markets.filter((m) => {
      if (category === 'favorites') {
        if (!favSet.has(m.symbol)) return false;
      } else if (m.category !== category) {
        return false;
      }
      if (category === 'tradfi' && tradfiSub !== 'all') {
        const ut = m.underlyingType.toUpperCase();
        if (tradfiSub === 'EQUITY' && !ut.includes('EQUITY') && ut !== 'PREMARKET') return false;
        if (tradfiSub === 'COMMODITY' && ut !== 'COMMODITY') return false;
        if (tradfiSub === 'FX' && ut !== 'FX' && ut !== 'FOREX') return false;
      }
      if (category === 'crypto') {
        if (cryptoFilter === 'gainers' && m.priceChangePercent <= 0) return false;
        if (cryptoFilter === 'losers' && m.priceChangePercent >= 0) return false;
      }
      if (q && !m.symbol.includes(q) && !m.baseAsset.includes(q)) return false;
      return true;
    });

    list = [...list].sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1;
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * mul;
      return (a[sortKey] - b[sortKey]) * mul;
    });

    if (category === 'crypto' && cryptoFilter === 'topVol') {
      list = list.slice(0, 40);
    }
    if (category === 'crypto' && cryptoFilter === 'gainers') {
      list = list.sort((a, b) => b.priceChangePercent - a.priceChangePercent).slice(0, 40);
    }
    if (category === 'crypto' && cryptoFilter === 'losers') {
      list = list.sort((a, b) => a.priceChangePercent - b.priceChangePercent).slice(0, 40);
    }

    return list;
  }, [markets, category, tradfiSub, cryptoFilter, query, sortKey, sortDir, favSet]);

  return (
    <aside className="flex flex-col h-full bg-[#10151e] border-r border-[#1e2736] select-none min-w-0">
      {/* Category Switcher: Crypto / TradFi / Favorites */}
      <div className="p-2.5 border-b border-[#1e2736] space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <span className="text-xs font-semibold text-[#e6edf3]">Котировки Binance Futures</span>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1 text-[#94a3b8] hover:text-white rounded cursor-pointer"
              aria-label="Закрыть список пар"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 p-0.5 bg-[#0b0e14] rounded-md border border-[#1e2736]">
          <button
            type="button"
            onClick={() => setCategory('crypto')}
            className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'crypto'
                ? 'bg-[#1b2434] text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf3]'
            }`}
          >
            Крипто <span className="text-[11px] text-[#64748b] tabular-nums ml-0.5">{counts.crypto}</span>
          </button>
          <button
            type="button"
            onClick={() => setCategory('tradfi')}
            className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'tradfi'
                ? 'bg-[#1b2434] text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf3]'
            }`}
          >
            TradFi <span className="text-[11px] text-[#64748b] tabular-nums ml-0.5">{counts.tradfi}</span>
          </button>
          <button
            type="button"
            onClick={() => setCategory('favorites')}
            className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center justify-center gap-1 ${
              category === 'favorites'
                ? 'bg-[#1b2434] text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf3]'
            }`}
          >
            <Star className="w-3 h-3" />
            <span className="tabular-nums">{favorites.length}</span>
          </button>
        </div>

        {/* Sub-filters */}
        {category === 'tradfi' && (
          <div className="flex items-center gap-1 overflow-x-auto">
            {([
              ['all', 'Все'],
              ['EQUITY', 'Акции'],
              ['COMMODITY', 'Сырьё'],
              ['FX', 'Форекс'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTradfiSub(id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tradfiSub === id
                    ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                    : 'text-[#94a3b8] hover:text-[#e6edf3] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {category === 'crypto' && (
          <div className="flex items-center gap-1 overflow-x-auto">
            {([
              ['all', 'Все'],
              ['topVol', 'Топ объём'],
              ['gainers', 'Рост'],
              ['losers', 'Падение'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCryptoFilter(id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  cryptoFilter === id
                    ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                    : 'text-[#94a3b8] hover:text-[#e6edf3] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Search */}
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Поиск пары (BTC, XAU, TSLA)..."
            className="w-full h-8 pl-8 pr-7 bg-[#0b0e14] border border-[#1e2736] focus:border-blue-500/60 focus:outline-none rounded-md text-xs text-[#e6edf3] placeholder:text-[#64748b] transition-colors"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#e6edf3] cursor-pointer"
              aria-label="Очистить поиск"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Column Headers */}
      <div className="grid grid-cols-[1fr_82px_66px] items-center px-2.5 py-1.5 border-b border-[#1e2736] text-[11px] text-[#64748b] shrink-0">
        <button
          type="button"
          onClick={() => handleSort('symbol')}
          className="flex items-center gap-1 hover:text-[#e6edf3] transition-colors text-left cursor-pointer whitespace-nowrap"
        >
          <span>Пара</span>
          <span className="text-[#475569]">/</span>
          <span
            onClick={(e) => {
              e.stopPropagation();
              handleSort('quoteVolume');
            }}
            className="hover:text-[#e6edf3]"
          >
            Объём
          </span>
          {(sortKey === 'symbol' || sortKey === 'quoteVolume') && (
            <ArrowUpDown className="w-2.5 h-2.5 opacity-70" />
          )}
        </button>
        <button
          type="button"
          onClick={() => handleSort('lastPrice')}
          className="flex items-center justify-end gap-1 hover:text-[#e6edf3] transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>Цена</span>
        </button>
        <button
          type="button"
          onClick={() => handleSort('priceChangePercent')}
          className="flex items-center justify-end gap-1 hover:text-[#e6edf3] transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>24ч %</span>
        </button>
      </div>

      {/* Market List */}
      <div className="flex-1 overflow-y-auto terminal-scroll">
        {loading && markets.length === 0 ? (
          <div className="p-2 space-y-1">
            {Array.from({ length: 14 }).map((_, i) => (
              <div
                key={i}
                className="h-[42px] rounded bg-[#151c27]/70 animate-pulse"
              />
            ))}
          </div>
        ) : error && markets.length === 0 ? (
          <div className="p-5 text-center space-y-3">
            <p className="text-xs text-red-400 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 text-xs font-medium bg-[#1b2434] hover:bg-[#243045] text-[#e6edf3] rounded-md cursor-pointer transition-colors"
            >
              Повторить
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-[#94a3b8]">
              {category === 'favorites'
                ? 'Список избранного пуст. Нажмите на звезду рядом с нужной парой.'
                : 'Пары по заданному фильтру не найдены.'}
            </p>
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
              >
                Сбросить поиск
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-[#171e2b]">
            {filtered.map((m) => {
              const isActive = m.symbol === selectedSymbol;
              const isFav = favSet.has(m.symbol);
              const isUp = m.priceChangePercent >= 0;

              return (
                <div
                  key={m.symbol}
                  onClick={() => {
                    onSelectSymbol(m.symbol);
                    onCloseMobile?.();
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectSymbol(m.symbol);
                      onCloseMobile?.();
                    }
                  }}
                  className={`grid grid-cols-[1fr_82px_66px] items-center px-2.5 h-[44px] cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-[#1a2436] text-white'
                      : 'hover:bg-[#151c27] text-[#e6edf3]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 pr-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(m.symbol);
                      }}
                      aria-label={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
                      className={`p-0.5 rounded shrink-0 cursor-pointer transition-colors ${
                        isFav
                          ? 'text-amber-400 hover:text-amber-300'
                          : 'text-[#475569] hover:text-[#94a3b8]'
                      }`}
                    >
                      <Star className="w-3 h-3" fill={isFav ? 'currentColor' : 'none'} />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold truncate">{m.baseAsset}</span>
                        <span className="text-[10px] text-[#64748b] shrink-0">
                          {m.category === 'tradfi' ? underlyingTypeLabel(m.underlyingType) : 'USDT'}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#64748b] tabular-nums font-mono truncate">
                        {formatCompactUSD(m.quoteVolume)} · {formatFunding(m.fundingRate)}
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono text-[11px] tabular-nums text-[#e6edf3] pr-1">
                    {formatPrice(m.lastPrice, m.tickSize)}
                  </div>

                  <div
                    className={`text-right font-mono text-[11px] font-medium tabular-nums ${
                      isUp ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatPercent(m.priceChangePercent)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
