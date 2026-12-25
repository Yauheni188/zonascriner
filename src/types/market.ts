export type MarketCategory = 'crypto' | 'tradfi' | 'favorites';
export type TradFiSubType = 'all' | 'COMMODITY' | 'EQUITY' | 'FX';
export type CryptoFilter = 'all' | 'topVol' | 'gainers' | 'losers';
export type Timeframe = '5m' | '15m' | '1h' | '4h' | '1d';

export interface MarketTicker {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  category: 'crypto' | 'tradfi';
  underlyingType: string;
  underlyingSubType: string[];
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: number;
  lastPrice: number;
  priceChangePercent: number;
  highPrice: number;
  lowPrice: number;
  quoteVolume: number;
  baseVolume: number;
  markPrice: number;
  indexPrice: number;
  fundingRate: number;
  nextFundingTime: number;
}

export interface Candle {
  time: number; // ms epoch open time
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  quoteVolume: number;
  takerBuyBaseVolume: number;
  takerSellBaseVolume: number;
  delta: number; // buy - sell base volume
  trades: number;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
  notional: number;
}

export interface OrderBookWall {
  side: 'bid' | 'ask';
  priceStart: number;
  priceEnd: number;
  midPrice: number;
  notional: number;
  qty: number;
  intensity: number; // 0..1 normalized
  distancePct: number;
}

export interface OpenInterestPoint {
  time: number;
  openInterest: number;
  openInterestValue: number;
}

export interface TakerRatioPoint {
  time: number;
  buySellRatio: number;
  buyVol: number;
  sellVol: number;
}

export interface ForceOrderEvent {
  id: string;
  symbol: string;
  side: 'SELL' | 'BUY'; // SELL = Long liquidated, BUY = Short liquidated
  price: number;
  qty: number;
  notional: number;
  time: number;
}

export interface ChartPayload {
  symbol: string;
  interval: Timeframe;
  candles: Candle[];
  htfInterval: Timeframe | null;
  htfCandles: Candle[];
  orderBook: {
    bids: OrderBookLevel[];
    asks: OrderBookLevel[];
    bestBid: number;
    bestAsk: number;
    spreadPct: number;
    totalBidNotional: number;
    totalAskNotional: number;
    walls: OrderBookWall[];
  };
  openInterest: {
    current: number;
    currentValue: number;
    changePct: number;
    history: OpenInterestPoint[];
  };
  takerRatio: TakerRatioPoint[];
  funding: {
    markPrice: number;
    indexPrice: number;
    lastFundingRate: number;
    nextFundingTime: number;
  };
  liquidations: ForceOrderEvent[];
  fetchedAt: number;
}

export type StructureBreakType = 'BOS' | 'CHoCH';

export interface StructureBreak {
  id: string;
  type: StructureBreakType;
  direction: 'bullish' | 'bearish';
  level: number;
  fromTime: number;
  toTime: number;
  fromIndex: number;
  toIndex: number;
}

export interface FVGZone {
  id: string;
  direction: 'bullish' | 'bearish';
  top: number;
  bottom: number;
  startTime: number;
  startIndex: number;
  mitigated: boolean;
  mitigatedIndex: number | null;
}

export interface LiquiditySweep {
  id: string;
  direction: 'bullish' | 'bearish'; // bullish = swept low (stops below) and reversed up
  sweptLevel: number;
  extremePrice: number;
  time: number;
  index: number;
  sourceTime: number;
}

export interface InducementShelf {
  id: string;
  kind: 'EQL' | 'EQH';
  direction: 'bullish' | 'bearish'; // bullish = EQL ahead of demand POI
  price: number;
  firstIndex: number;
  secondIndex: number;
  firstTime: number;
  secondTime: number;
  swept: boolean;
}

export interface POIZone {
  id: string;
  timeframe: Timeframe;
  source: 'LTF' | 'HTF';
  kind: 'OB' | 'SD'; // Order Block vs Supply/Demand base
  direction: 'demand' | 'supply';
  proximal: number; // nearest to current price (entry edge)
  distal: number; // farthest extreme (invalidation edge)
  top: number;
  bottom: number;
  originTime: number;
  originIndex: number;
  impulseTime: number;
  mitigated: boolean;
  mitigatedIndex: number | null;
  mitigatedTime: number | null;
  wickTrimmed: boolean;
  // Strategy checklist from PDF:
  hasStructureBreak: boolean;
  structureBreakType: StructureBreakType | null;
  hasFVG: boolean;
  fvgTop: number | null;
  fvgBottom: number | null;
  hasLiquiditySweep: boolean;
  hasInducement: boolean;
  inducementPrice: number | null;
  inOptimalRange: boolean; // Demand in Discount (<50%), Supply in Premium (>50%)
  score: number; // 0..5 matched strategy criteria
  strength: 'high' | 'medium' | 'basic';
  distancePct: number;
  baseCandleCount: number;
}

export interface SwingRange {
  high: number;
  low: number;
  equilibrium: number;
  currentPositionPct: number; // 0 = low, 100 = high
  zone: 'discount' | 'premium' | 'equilibrium';
  trend: 'bullish' | 'bearish' | 'range';
}

export interface LiquidationCluster {
  id: string;
  side: 'long' | 'short'; // long liqs below price, short liqs above price
  leverage: 10 | 25 | 50 | 100;
  priceStart: number;
  priceEnd: number;
  midPrice: number;
  estimatedNotional: number;
  intensity: number; // 0..1
  distancePct: number;
}

export interface POIFilterOptions {
  freshOnly: boolean;
  requireFVG: boolean;
  requireStructureBreak: boolean;
  trimLongWicks: boolean;
  showOB: boolean;
  showSD: boolean;
}

export interface IndicatorToggles {
  poi: boolean;
  fvg: boolean;
  structure: boolean;
  sweepsAndIdm: boolean;
  premiumDiscount: boolean;
  orderbookHeatmap: boolean;
  liquidations: boolean;
  volume: boolean;
  cvd: boolean;
  mtf: boolean;
}

export interface AnalysisResult {
  summary: string;
  marketBias: 'bullish' | 'bearish' | 'neutral';
  keyZoneSummary: string;
  liquidityNotes: string[];
  entryPlan: string;
  invalidation: string;
  riskNotes: string;
  thinkingSummary: string;
  model: string;
  generatedAt: number;
}
