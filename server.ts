import express from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import type {
  ChartPayload,
  Candle,
  ForceOrderEvent,
  MarketTicker,
  OrderBookLevel,
  OrderBookWall,
  Timeframe,
} from './src/types/market.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const BINANCE_FAPI = 'https://fapi.binance.com';
const BINANCE_WS_FORCE_ORDER = 'wss://fstream.binance.com/ws/!forceOrder@arr';

const VALID_INTERVALS = new Set<Timeframe>(['5m', '15m', '1h', '4h', '1d']);
const HTF_MAP: Record<Timeframe, Timeframe | null> = {
  '5m': '1h',
  '15m': '4h',
  '1h': '4h',
  '4h': '1d',
  '1d': null,
};

const SYMBOL_RE = /^[A-Z0-9]{2,24}$/;

// Shared Gemini client initialized strictly server-side
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// ---- In-memory caches & real-time liquidation stream buffer ----

interface ExchangeSymbolMeta {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  category: 'crypto' | 'tradfi';
  underlyingType: string;
  underlyingSubType: string[];
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: number;
}

let exchangeInfoCache: { data: ExchangeSymbolMeta[]; expiresAt: number } | null = null;
let marketsCache: { data: MarketTicker[]; expiresAt: number } | null = null;

const MAX_LIQ_EVENTS = 400;
const recentLiquidations: ForceOrderEvent[] = [];
const sseClients = new Set<express.Response>();

function broadcastLiquidation(evt: ForceOrderEvent): void {
  const payload = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function connectLiquidationStream(): void {
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let ws: WebSocket | null = null;

  const scheduleReconnect = () => {
    if (reconnectTimer) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectLiquidationStream();
    }, 5000);
  };

  try {
    ws = new WebSocket(BINANCE_WS_FORCE_ORDER);
    ws.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        const msg = JSON.parse(raw) as {
          e?: string;
          E?: number;
          o?: {
            s?: string;
            S?: 'SELL' | 'BUY';
            ap?: string;
            p?: string;
            q?: string;
            l?: string;
            T?: number;
          };
        };
        const o = msg?.o;
        if (!o || !o.s || (o.S !== 'SELL' && o.S !== 'BUY')) return;
        const price = Number(o.ap && Number(o.ap) > 0 ? o.ap : o.p || 0);
        const qty = Number(o.l && Number(o.l) > 0 ? o.l : o.q || 0);
        if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) return;

        const evt: ForceOrderEvent = {
          id: `${o.s}-${o.T || msg.E || Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          symbol: o.s,
          side: o.S,
          price,
          qty,
          notional: price * qty,
          time: Number(o.T || msg.E || Date.now()),
        };

        recentLiquidations.unshift(evt);
        if (recentLiquidations.length > MAX_LIQ_EVENTS) {
          recentLiquidations.length = MAX_LIQ_EVENTS;
        }
        broadcastLiquidation(evt);
      } catch {
        // Ignore malformed tick messages
      }
    };
    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      scheduleReconnect();
    };
  } catch {
    scheduleReconnect();
  }
}

connectLiquidationStream();

// ---- Binance Futures REST helpers ----

async function fetchJson<T>(url: string, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Potok-Terminal/1.0',
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Binance API ${res.status}: ${body.slice(0, 180)}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function getExchangeSymbols(): Promise<ExchangeSymbolMeta[]> {
  const now = Date.now();
  if (exchangeInfoCache && exchangeInfoCache.expiresAt > now) {
    return exchangeInfoCache.data;
  }

  const info = await fetchJson<{
    symbols: Array<{
      symbol: string;
      status: string;
      contractType: string;
      baseAsset: string;
      quoteAsset: string;
      underlyingType?: string;
      underlyingSubType?: string[];
      pricePrecision?: number;
      quantityPrecision?: number;
      filters?: Array<{ filterType: string; tickSize?: string }>;
    }>;
  }>(`${BINANCE_FAPI}/fapi/v1/exchangeInfo`);

  const list: ExchangeSymbolMeta[] = [];
  for (const s of info.symbols || []) {
    if (s.status !== 'TRADING') continue;
    if (s.contractType !== 'PERPETUAL' && s.contractType !== 'TRADIFI_PERPETUAL') continue;
    if (s.quoteAsset !== 'USDT') continue;

    const subTypes = Array.isArray(s.underlyingSubType) ? s.underlyingSubType : [];
    const uType = (s.underlyingType || 'COIN').toUpperCase();
    const isTradFi =
      s.contractType === 'TRADIFI_PERPETUAL' ||
      subTypes.some((t) => /tradfi/i.test(t)) ||
      uType === 'COMMODITY' ||
      uType === 'EQUITY' ||
      uType === 'FOREX';

    const priceFilter = s.filters?.find((f) => f.filterType === 'PRICE_FILTER');
    const tickSize = Number(priceFilter?.tickSize || 0) || Math.pow(10, -(s.pricePrecision ?? 2));

    list.push({
      symbol: s.symbol,
      baseAsset: s.baseAsset,
      quoteAsset: s.quoteAsset,
      category: isTradFi ? 'tradfi' : 'crypto',
      underlyingType: uType,
      underlyingSubType: subTypes,
      pricePrecision: s.pricePrecision ?? 2,
      quantityPrecision: s.quantityPrecision ?? 2,
      tickSize,
    });
  }

  exchangeInfoCache = { data: list, expiresAt: now + 5 * 60 * 1000 };
  return list;
}

async function getMarkets(): Promise<MarketTicker[]> {
  const now = Date.now();
  if (marketsCache && marketsCache.expiresAt > now) {
    return marketsCache.data;
  }

  const [symbolsMeta, tickers24h, premiums] = await Promise.all([
    getExchangeSymbols(),
    fetchJson<
      Array<{
        symbol: string;
        lastPrice: string;
        priceChangePercent: string;
        highPrice: string;
        lowPrice: string;
        quoteVolume: string;
        volume: string;
      }>
    >(`${BINANCE_FAPI}/fapi/v1/ticker/24hr`),
    fetchJson<
      Array<{
        symbol: string;
        markPrice: string;
        indexPrice: string;
        lastFundingRate: string;
        nextFundingTime: number;
      }>
    >(`${BINANCE_FAPI}/fapi/v1/premiumIndex`),
  ]);

  const tickerMap = new Map(tickers24h.map((t) => [t.symbol, t]));
  const premMap = new Map(premiums.map((p) => [p.symbol, p]));

  const merged: MarketTicker[] = [];
  for (const meta of symbolsMeta) {
    const t = tickerMap.get(meta.symbol);
    if (!t) continue;
    const p = premMap.get(meta.symbol);
    const lastPrice = Number(t.lastPrice);
    if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

    merged.push({
      symbol: meta.symbol,
      baseAsset: meta.baseAsset,
      quoteAsset: meta.quoteAsset,
      category: meta.category,
      underlyingType: meta.underlyingType,
      underlyingSubType: meta.underlyingSubType,
      pricePrecision: meta.pricePrecision,
      quantityPrecision: meta.quantityPrecision,
      tickSize: meta.tickSize,
      lastPrice,
      priceChangePercent: Number(t.priceChangePercent) || 0,
      highPrice: Number(t.highPrice) || lastPrice,
      lowPrice: Number(t.lowPrice) || lastPrice,
      quoteVolume: Number(t.quoteVolume) || 0,
      baseVolume: Number(t.volume) || 0,
      markPrice: Number(p?.markPrice) || lastPrice,
      indexPrice: Number(p?.indexPrice) || lastPrice,
      fundingRate: Number(p?.lastFundingRate) || 0,
      nextFundingTime: Number(p?.nextFundingTime) || 0,
    });
  }

  merged.sort((a, b) => b.quoteVolume - a.quoteVolume);
  marketsCache = { data: merged, expiresAt: now + 4000 };
  return merged;
}

function parseKlines(raw: Array<Array<string | number>>): Candle[] {
  return raw.map((k) => {
    const volume = Number(k[5]) || 0;
    const takerBuyBaseVolume = Number(k[9]) || 0;
    const takerSellBaseVolume = Math.max(0, volume - takerBuyBaseVolume);
    return {
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume,
      quoteVolume: Number(k[7]) || 0,
      takerBuyBaseVolume,
      takerSellBaseVolume,
      delta: takerBuyBaseVolume - takerSellBaseVolume,
      trades: Number(k[8]) || 0,
    };
  });
}

function buildOrderBookWalls(
  bids: OrderBookLevel[],
  asks: OrderBookLevel[],
  midPrice: number
): OrderBookWall[] {
  if (midPrice <= 0) return [];
  const allLevels = [...bids, ...asks];
  if (allLevels.length === 0) return [];

  const maxBidDist = bids.length > 0 ? Math.abs(midPrice - bids[bids.length - 1].price) : midPrice * 0.02;
  const maxAskDist = asks.length > 0 ? Math.abs(asks[asks.length - 1].price - midPrice) : midPrice * 0.02;
  const rangeHalf = Math.max(maxBidDist, maxAskDist, midPrice * 0.004);

  const binCount = 28;
  const binSize = rangeHalf / binCount;

  const bucketSide = (levels: OrderBookLevel[], side: 'bid' | 'ask') => {
    const bins = new Map<number, { notional: number; qty: number }>();
    for (const lvl of levels) {
      const idx = Math.floor(Math.abs(lvl.price - midPrice) / binSize);
      const clamped = Math.min(idx, binCount - 1);
      const cur = bins.get(clamped) || { notional: 0, qty: 0 };
      cur.notional += lvl.notional;
      cur.qty += lvl.qty;
      bins.set(clamped, cur);
    }
    const items: OrderBookWall[] = [];
    for (const [idx, val] of bins.entries()) {
      const start = side === 'ask' ? midPrice + idx * binSize : midPrice - (idx + 1) * binSize;
      const end = side === 'ask' ? midPrice + (idx + 1) * binSize : midPrice - idx * binSize;
      const center = (start + end) / 2;
      items.push({
        side,
        priceStart: Math.min(start, end),
        priceEnd: Math.max(start, end),
        midPrice: center,
        notional: val.notional,
        qty: val.qty,
        intensity: 0,
        distancePct: ((center - midPrice) / midPrice) * 100,
      });
    }
    return items;
  };

  const bidWalls = bucketSide(bids, 'bid');
  const askWalls = bucketSide(asks, 'ask');
  const combined = [...bidWalls, ...askWalls];
  const maxNotional = Math.max(...combined.map((w) => w.notional), 1);
  for (const w of combined) {
    w.intensity = Math.min(1, w.notional / maxNotional);
  }
  return combined.sort((a, b) => b.midPrice - a.midPrice);
}

// ---- Express App ----

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: Date.now() });
  });

  // Live Binance Futures markets list (Crypto + TradFi)
  app.get('/api/markets', async (_req, res) => {
    try {
      const markets = await getMarkets();
      res.json({
        markets,
        updatedAt: Date.now(),
        counts: {
          crypto: markets.filter((m) => m.category === 'crypto').length,
          tradfi: markets.filter((m) => m.category === 'tradfi').length,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка загрузки рынков Binance Futures';
      res.status(502).json({ error: message });
    }
  });

  // Full chart + orderbook liquidity + OI + taker ratio + funding + liquidations
  app.get('/api/chart', async (req, res) => {
    const rawSymbol = String(req.query.symbol || 'BTCUSDT').toUpperCase().trim();
    const rawInterval = String(req.query.interval || '15m').trim() as Timeframe;
    const limit = Math.min(Math.max(Number(req.query.limit) || 320, 80), 500);
    const includeMtf = req.query.mtf !== 'false';

    if (!SYMBOL_RE.test(rawSymbol)) {
      res.status(400).json({ error: 'Некорректный тикер пары' });
      return;
    }
    if (!VALID_INTERVALS.has(rawInterval)) {
      res.status(400).json({ error: 'Некорректный таймфрейм' });
      return;
    }

    const htfInterval = includeMtf ? HTF_MAP[rawInterval] : null;

    try {
      const [
        klinesRaw,
        htfRaw,
        depthRaw,
        oiCurrentRaw,
        oiHistRaw,
        takerRaw,
        premRaw,
      ] = await Promise.all([
        fetchJson<Array<Array<string | number>>>(
          `${BINANCE_FAPI}/fapi/v1/klines?symbol=${rawSymbol}&interval=${rawInterval}&limit=${limit}`
        ),
        htfInterval
          ? fetchJson<Array<Array<string | number>>>(
              `${BINANCE_FAPI}/fapi/v1/klines?symbol=${rawSymbol}&interval=${htfInterval}&limit=200`
            ).catch(() => [])
          : Promise.resolve([]),
        fetchJson<{ bids: [string, string][]; asks: [string, string][] }>(
          `${BINANCE_FAPI}/fapi/v1/depth?symbol=${rawSymbol}&limit=500`
        ).catch(() => ({ bids: [] as [string, string][], asks: [] as [string, string][] })),
        fetchJson<{ openInterest: string }>(
          `${BINANCE_FAPI}/fapi/v1/openInterest?symbol=${rawSymbol}`
        ).catch(() => ({ openInterest: '0' })),
        fetchJson<
          Array<{
            sumOpenInterest: string;
            sumOpenInterestValue: string;
            timestamp: number;
          }>
        >(
          `${BINANCE_FAPI}/futures/data/openInterestHist?symbol=${rawSymbol}&period=${rawInterval}&limit=80`
        ).catch(() => []),
        fetchJson<
          Array<{
            buySellRatio: string;
            buyVol: string;
            sellVol: string;
            timestamp: number;
          }>
        >(
          `${BINANCE_FAPI}/futures/data/takerlongshortRatio?symbol=${rawSymbol}&period=${rawInterval}&limit=60`
        ).catch(() => []),
        fetchJson<{
          markPrice: string;
          indexPrice: string;
          lastFundingRate: string;
          nextFundingTime: number;
        }>(`${BINANCE_FAPI}/fapi/v1/premiumIndex?symbol=${rawSymbol}`).catch(() => ({
          markPrice: '0',
          indexPrice: '0',
          lastFundingRate: '0',
          nextFundingTime: 0,
        })),
      ]);

      const candles = parseKlines(klinesRaw);
      const htfCandles = parseKlines(htfRaw);
      const lastClose = candles.length > 0 ? candles[candles.length - 1].close : Number(premRaw.markPrice) || 0;

      const bids: OrderBookLevel[] = (depthRaw.bids || []).map(([p, q]) => {
        const price = Number(p);
        const qty = Number(q);
        return { price, qty, notional: price * qty };
      });
      const asks: OrderBookLevel[] = (depthRaw.asks || []).map(([p, q]) => {
        const price = Number(p);
        const qty = Number(q);
        return { price, qty, notional: price * qty };
      });

      const bestBid = bids.length > 0 ? bids[0].price : lastClose;
      const bestAsk = asks.length > 0 ? asks[0].price : lastClose;
      const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : lastClose;
      const spreadPct = midPrice > 0 ? ((bestAsk - bestBid) / midPrice) * 100 : 0;

      const totalBidNotional = bids.reduce((acc, b) => acc + b.notional, 0);
      const totalAskNotional = asks.reduce((acc, a) => acc + a.notional, 0);
      const walls = buildOrderBookWalls(bids, asks, midPrice);

      const oiHistory = (oiHistRaw || []).map((item) => ({
        time: Number(item.timestamp),
        openInterest: Number(item.sumOpenInterest) || 0,
        openInterestValue: Number(item.sumOpenInterestValue) || 0,
      }));
      const currentOi = Number(oiCurrentRaw.openInterest) || (oiHistory.at(-1)?.openInterest ?? 0);
      const currentOiValue = currentOi * lastClose || (oiHistory.at(-1)?.openInterestValue ?? 0);
      const firstOiVal = oiHistory.length > 0 ? oiHistory[0].openInterestValue : currentOiValue;
      const oiChangePct = firstOiVal > 0 ? ((currentOiValue - firstOiVal) / firstOiVal) * 100 : 0;

      const takerRatio = (takerRaw || []).map((t) => ({
        time: Number(t.timestamp),
        buySellRatio: Number(t.buySellRatio) || 1,
        buyVol: Number(t.buyVol) || 0,
        sellVol: Number(t.sellVol) || 0,
      }));

      const symbolLiqs = recentLiquidations.filter((e) => e.symbol === rawSymbol).slice(0, 80);

      const payload: ChartPayload = {
        symbol: rawSymbol,
        interval: rawInterval,
        candles,
        htfInterval,
        htfCandles,
        orderBook: {
          bids: bids.slice(0, 25),
          asks: asks.slice(0, 25),
          bestBid,
          bestAsk,
          spreadPct,
          totalBidNotional,
          totalAskNotional,
          walls,
        },
        openInterest: {
          current: currentOi,
          currentValue: currentOiValue,
          changePct: oiChangePct,
          history: oiHistory,
        },
        takerRatio,
        funding: {
          markPrice: Number(premRaw.markPrice) || lastClose,
          indexPrice: Number(premRaw.indexPrice) || lastClose,
          lastFundingRate: Number(premRaw.lastFundingRate) || 0,
          nextFundingTime: Number(premRaw.nextFundingTime) || 0,
        },
        liquidations: symbolLiqs,
        fetchedAt: Date.now(),
      };

      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка загрузки данных графика';
      res.status(502).json({ error: message });
    }
  });

  // Recent real forced liquidations snapshot
  app.get('/api/liquidations', (req, res) => {
    const rawSymbol = String(req.query.symbol || '').toUpperCase().trim();
    if (rawSymbol && SYMBOL_RE.test(rawSymbol)) {
      res.json({
        symbol: rawSymbol,
        events: recentLiquidations.filter((e) => e.symbol === rawSymbol).slice(0, 100),
        marketEvents: recentLiquidations.slice(0, 80),
      });
      return;
    }
    res.json({
      events: recentLiquidations.slice(0, 120),
    });
  });

  // Real-time SSE stream for Binance forced liquidations
  app.get('/api/stream/liquidations', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Deep SMC / POI Strategy Analysis via Gemini (gemini-helium with high thinking)
  app.post('/api/analyze', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'Ключ GEMINI_API_KEY не настроен. Проверьте настройки Secrets.',
      });
      return;
    }

    const body = req.body as {
      symbol?: string;
      interval?: string;
      price?: number;
      swingRange?: unknown;
      zones?: unknown;
      structureBreaks?: unknown;
      sweeps?: unknown;
      inducements?: unknown;
      orderbookSummary?: unknown;
      oiSummary?: unknown;
      fundingRate?: number;
      takerSummary?: unknown;
      liquidationSummary?: unknown;
      question?: string;
    };

    if (!body?.symbol || !SYMBOL_RE.test(String(body.symbol).toUpperCase())) {
      res.status(400).json({ error: 'Укажите корректную торговую пару для анализа.' });
      return;
    }

    const systemInstruction = `Ты — опытный институциональный трейдер, работающий строго по методологии Smart Money / Price Action и алгоритму разметки зон интереса (POI), описанному пользователем:
1. Поиск импульса и слома структуры: истинная зона интереса предшествует резкому импульсному выходу цены и обязана обновлять экстремум / ломать структуру (BOS или CHoCH).
2. Определение границ зоны: Order Block (последняя противоположная свеча перед импульсом, с подрезкой длинной тени по телу) или проторговка Supply/Demand (1–3 узкие свечи, от проксимальной до дистальной границы). Наличие имбаланса (FVG) усиливает зону.
3. Фильтрация через ликвидность: снятие ликвидности (Sweep) перед импульсом, наличие побуждения (Inducement / EQH / EQL) перед самой зоной и свежесть (Unmitigated — нетестированные зоны приоритетны).
4. Синхронизация таймфреймов: старшие зоны (H4/H1) в контексте тренда (покупки в Discount < 50%, продажи в Premium > 50%); вход на младших (M15/M5) только после подтверждения слома структуры, не вслепую лимиткой.

Опирайся исключительно на переданные реальные рыночные данные Binance Futures. Не выдумывай цены и уровни, которых нет в снимке. Отвечай строго на русском языке, лаконично, чётко и без воды. Формат — JSON по заданной схеме.`;

    const promptPayload = {
      symbol: body.symbol,
      interval: body.interval,
      currentPrice: body.price,
      swingRange: body.swingRange,
      activePoiZones: body.zones,
      structureBreaks: body.structureBreaks,
      liquiditySweeps: body.sweeps,
      inducementShelves: body.inducements,
      orderbookLiquidity: body.orderbookSummary,
      openInterest: body.oiSummary,
      fundingRatePct: typeof body.fundingRate === 'number' ? (body.fundingRate * 100).toFixed(4) : null,
      takerBuySell: body.takerSummary,
      liquidations: body.liquidationSummary,
      userQuestion: body.question ? String(body.question).slice(0, 500) : null,
    };

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: `Проанализируй текущую рыночную структуру, ликвидность, ликвидации и зоны интереса (POI) для пары ${body.symbol} (${body.interval}). Данные снимка:\n${JSON.stringify(promptPayload)}`,
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              marketBias: {
                type: 'string',
                enum: ['bullish', 'bearish', 'neutral'],
              },
              summary: {
                type: 'string',
                description: 'Краткий вывод о тренде, фазе рынка (Discount/Premium) и силе импульса.',
              },
              keyZoneSummary: {
                type: 'string',
                description: 'Разбор самой сильной свежей POI (границы, OB/S&D, BOS/CHoCH, FVG, снятие ликвидности, IDM).',
              },
              liquidityNotes: {
                type: 'array',
                items: { type: 'string' },
                description: '3–4 пункта по крупным стенам стакана, расчётным кластерам ликвидаций, OI и taker-дельте.',
              },
              entryPlan: {
                type: 'string',
                description: 'План подтверждения точки входа на младшем ТФ (что ждать при касании POI).',
              },
              invalidation: {
                type: 'string',
                description: 'Уровень и условие отмены сценария.',
              },
              riskNotes: {
                type: 'string',
                description: 'Предупреждения о рисках (фандинг, возможный сбор IDM, слабые зоны).',
              },
            },
            required: [
              'marketBias',
              'summary',
              'keyZoneSummary',
              'liquidityNotes',
              'entryPlan',
              'invalidation',
              'riskNotes',
            ],
          },
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim() || '{}';
      const parsed = JSON.parse(rawText) as {
        marketBias?: 'bullish' | 'bearish' | 'neutral';
        summary?: string;
        keyZoneSummary?: string;
        liquidityNotes?: string[];
        entryPlan?: string;
        invalidation?: string;
        riskNotes?: string;
      };

      const thoughtBlocks: string[] = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'thought' && Array.isArray(step.summary)) {
          const text = step.summary
            .filter((c) => c.type === 'text' && 'text' in c && typeof c.text === 'string')
            .map((c) => (c as { text: string }).text)
            .join('');
          if (text) thoughtBlocks.push(text);
        }
      }

      res.json({
        marketBias: parsed.marketBias || 'neutral',
        summary: parsed.summary || '',
        keyZoneSummary: parsed.keyZoneSummary || '',
        liquidityNotes: Array.isArray(parsed.liquidityNotes) ? parsed.liquidityNotes : [],
        entryPlan: parsed.entryPlan || '',
        invalidation: parsed.invalidation || '',
        riskNotes: parsed.riskNotes || '',
        thinkingSummary: thoughtBlocks.join('\n\n'),
        model: 'gemini-helium',
        generatedAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка анализа Gemini API';
      if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
        res.status(403).json({
          error: 'Проверьте валидность GEMINI_API_KEY в панели Settings > Secrets.',
        });
        return;
      }
      if (/429|RESOURCE_EXHAUSTED/i.test(msg)) {
        res.status(429).json({
          error: 'Превышен лимит запросов к Gemini API. Попробуйте немного позже.',
        });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  // Vite dev middleware vs production static serve
  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Potok terminal running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
