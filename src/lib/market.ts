import { bybitBaseUrl } from "@/lib/bybit";

export const EXCHANGE = "bybit";
export const SUPPORTED_PAIRS = ["BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT"] as const;
export type TradingPair = (typeof SUPPORTED_PAIRS)[number];
export type ChartRange = "1D" | "1W" | "1M";

export type MarketSnapshot = {
  pair: TradingPair;
  price: number;
  changePercent: number;
  high24h: number;
  low24h: number;
  volume24h: number;
  chartPrices: number[];
  source: "bybit" | "fallback";
};

const BYBIT_REST = bybitBaseUrl();

const fallbackMarkets: Record<TradingPair, Omit<MarketSnapshot, "pair" | "chartPrices" | "source">> = {
  "BTC/USDT": { price: 67482.16, changePercent: 2.38, high24h: 68190, low24h: 65744, volume24h: 18320.6 },
  "ETH/USDT": { price: 3521.84, changePercent: 1.72, high24h: 3598, low24h: 3442, volume24h: 94210.4 },
  "SOL/USDT": { price: 148.52, changePercent: -0.64, high24h: 153.8, low24h: 146.2, volume24h: 683120.2 },
  "BNB/USDT": { price: 587.32, changePercent: 0.91, high24h: 595.4, low24h: 579.1, volume24h: 23160.8 },
};

const rangeSettings: Record<ChartRange, { interval: string; limit: number }> = {
  "1D": { interval: "30", limit: 48 },
  "1W": { interval: "240", limit: 42 },
  "1M": { interval: "D", limit: 30 },
};

type BybitTicker = {
  symbol?: string;
  lastPrice?: string;
  price24hPcnt?: string;
  highPrice24h?: string;
  lowPrice24h?: string;
  turnover24h?: string;
  volume24h?: string;
};

type BybitKlineResult = {
  result?: { list?: string[][] };
};

function makeFallbackChart(pair: TradingPair, price: number, range: ChartRange): number[] {
  const count = range === "1M" ? 30 : 48;
  const pairOffset = SUPPORTED_PAIRS.indexOf(pair) * 1.7;
  return Array.from({ length: count }, (_, index) => {
    const progress = index / (count - 1);
    const drift = Math.sin(progress * Math.PI * 2 + pairOffset) * 0.009;
    const ripple = Math.sin(progress * Math.PI * 9 + pairOffset * 2) * 0.0035;
    const fine = Math.cos(progress * Math.PI * 21 + pairOffset) * 0.0012;
    return price * (1 - (drift + ripple + fine) + (progress - 0.5) * 0.004);
  });
}

async function fetchBybitJson(path: string, timeoutMs: number): Promise<unknown> {
  const response = await fetch(`${BYBIT_REST}${path}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`Bybit HTTP ${response.status}`);
  return (await response.json()) as unknown;
}

function parseTicker(pair: TradingPair, payload: unknown): MarketSnapshot | null {
  const list = (payload as { result?: { list?: BybitTicker[] } })?.result?.list;
  const ticker = list?.find((item) => item.symbol === pair.replace("/", "")) ?? list?.[0];
  if (!ticker) return null;

  const price = Number(ticker.lastPrice);
  if (!Number.isFinite(price) || price <= 0) return null;

  const changeRaw = Number(ticker.price24hPcnt);
  return {
    pair,
    price,
    changePercent: Number.isFinite(changeRaw) ? changeRaw * 100 : 0,
    high24h: Number(ticker.highPrice24h) || price,
    low24h: Number(ticker.lowPrice24h) || price,
    volume24h: Number(ticker.turnover24h) || Number(ticker.volume24h) || 0,
    chartPrices: [],
    source: "bybit",
  };
}

export async function getMarketBoard(): Promise<MarketSnapshot[]> {
  try {
    const snapshots = await Promise.all(
      SUPPORTED_PAIRS.map(async (pair) => {
        const payload = await fetchBybitJson(
          `/v5/market/tickers?category=spot&symbol=${pair.replace("/", "")}`,
          3500,
        );
        return parseTicker(pair, payload);
      }),
    );

    return SUPPORTED_PAIRS.map((pair, index) => {
      const snapshot = snapshots[index];
      if (snapshot) return snapshot;
      return { pair, ...fallbackMarkets[pair], chartPrices: [], source: "fallback" as const };
    });
  } catch {
    return SUPPORTED_PAIRS.map((pair) => ({
      pair,
      ...fallbackMarkets[pair],
      chartPrices: [],
      source: "fallback" as const,
    }));
  }
}

export async function getMarketSnapshot(
  pair: TradingPair,
  range: ChartRange = "1D",
): Promise<MarketSnapshot> {
  const fallback = fallbackMarkets[pair];
  let price = fallback.price;
  let changePercent = fallback.changePercent;
  let high24h = fallback.high24h;
  let low24h = fallback.low24h;
  let volume24h = fallback.volume24h;
  let receivedTicker = false;
  let chartPrices: number[] = [];

  const requests = await Promise.allSettled([
    fetchBybitJson(`/v5/market/tickers?category=spot&symbol=${pair.replace("/", "")}`, 4000),
    fetchBybitJson(
      `/v5/market/kline?category=spot&symbol=${pair.replace("/", "")}&interval=${rangeSettings[range].interval}&limit=${rangeSettings[range].limit}`,
      4000,
    ),
  ]);

  const tickerResult = requests[0];
  if (tickerResult.status === "fulfilled") {
    try {
      const snapshot = parseTicker(pair, tickerResult.value);
      if (snapshot) {
        price = snapshot.price;
        changePercent = snapshot.changePercent;
        high24h = snapshot.high24h;
        low24h = snapshot.low24h;
        volume24h = snapshot.volume24h;
        receivedTicker = true;
      }
    } catch {
      // Используем встроенный снимок бумажного рынка при повреждённом ответе.
    }
  }

  const candlesResult = requests[1];
  if (candlesResult.status === "fulfilled") {
    try {
      const payload = candlesResult.value as BybitKlineResult;
      const closes = (payload.result?.list ?? [])
        .map((candle) => Number(candle[4]))
        .filter((value) => Number.isFinite(value) && value > 0);
      if (closes.length > 0) {
        // Bybit возвращает свечи от новых к старым — разворачиваем в хронологическом порядке.
        chartPrices = closes.reverse();
      }
    } catch {
      // Синтетическая, но стабильная кривая сохраняет работоспособность дашборда офлайн.
    }
  }

  if (chartPrices.length < 2) {
    chartPrices = makeFallbackChart(pair, price, range);
  }

  return {
    pair,
    price,
    changePercent,
    high24h,
    low24h,
    volume24h,
    chartPrices,
    source: receivedTicker ? "bybit" : "fallback",
  };
}
