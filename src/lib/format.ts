export function formatPrice(price: number, tickSize?: number): string {
  if (!Number.isFinite(price)) return '—';
  let decimals = 2;
  if (tickSize && tickSize > 0 && tickSize < 1) {
    const str = tickSize.toString();
    if (str.includes('e-')) {
      decimals = Number(str.split('e-')[1]) || 2;
    } else if (str.includes('.')) {
      decimals = str.split('.')[1].replace(/0+$/, '').length;
    }
    decimals = Math.min(Math.max(decimals, 2), 8);
  } else if (price >= 1000) {
    decimals = 1;
  } else if (price >= 100) {
    decimals = 2;
  } else if (price >= 1) {
    decimals = 3;
  } else if (price >= 0.01) {
    decimals = 5;
  } else {
    decimals = 7;
  }
  return price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function formatCompactUSD(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}B`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${(abs / 1e3).toFixed(1)}K`;
  return `${sign}$${abs.toFixed(0)}`;
}

export function formatCompactBase(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e6) return `${sign}${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}${(abs / 1e3).toFixed(2)}K`;
  return `${sign}${abs.toFixed(2)}`;
}

export function formatPercent(value: number, withPlus = true): string {
  if (!Number.isFinite(value)) return '—';
  const sign = withPlus && value > 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

export function formatFunding(rate: number): string {
  if (!Number.isFinite(rate)) return '—';
  const pct = rate * 100;
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(4)}%`;
}

export function formatShortTime(ts: number, includeDate = false): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  if (!includeDate) return `${hh}:${mm}`;
  const dd = String(d.getDate()).padStart(2, '0');
  const mo = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mo} ${hh}:${mm}`;
}

export function formatCountdown(targetMs: number): string {
  const diff = Math.max(0, targetMs - Date.now());
  const h = Math.floor(diff / 3600000);
  const m = Math.floor((diff % 3600000) / 60000);
  const s = Math.floor((diff % 60000) / 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function timeframeLabel(tf: string): string {
  switch (tf) {
    case '5m':
      return '5м';
    case '15m':
      return '15м';
    case '1h':
      return '1ч';
    case '4h':
      return '4ч';
    case '1d':
      return '1д';
    default:
      return tf;
  }
}

export function underlyingTypeLabel(type: string): string {
  switch (type.toUpperCase()) {
    case 'COMMODITY':
      return 'Сырьё';
    case 'EQUITY':
    case 'KR_EQUITY':
    case 'CN_EQUITY':
    case 'HK_EQUITY':
    case 'TW_EQUITY':
      return 'Акции';
    case 'PREMARKET':
      return 'Премаркет';
    case 'FX':
    case 'FOREX':
      return 'Форекс';
    case 'INDEX':
      return 'Индекс';
    default:
      return 'Крипто';
  }
}
