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
  source: "binance" | "fallback" | "bybit";
};

const fallbackMarkets: Record<TradingPair, Omit<MarketSnapshot, "pair" | "chartPrices" | "source">> = {
  "BTC/USDT": { price: 67482.16, changePercent: 2.38, high24h: 68190, low24h: 65744, volume24h: 18320.6 },
  "ETH/USDT": { price: 3521.84, changePercent: 1.72, high24h: 3598, low24h: 3442, volume24h: 94210.4 },
  "SOL/USDT": { price: 148.52, changePercent: -0.64, high24h: 153.8, low24h: 146.2, volume24h: 683120.2 },
  "BNB/USDT": { price: 587.32, changePercent: 0.91, high24h: 595.4, low24h: 579.1, volume24h: 23160.8 },
};

const rangeSettings: Record<ChartRange, { interval: string; limit: number }> = {
  "1D": { interval: "30m", limit: 48 },
  "1W": { interval: "4h", limit: 42 },
  "1M": { interval: "1d", limit: 30 },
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

export async function getMarketBoard(): Promise<MarketSnapshot[]> {
  const symbols = encodeURIComponent(JSON.stringify(SUPPORTED_PAIRS.map((pair) => pair.replace("/", ""))));

  try {
    const response = await fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${symbols}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3500),
    });
    if (!response.ok) throw new Error("Market board unavailable");

    const tickers = (await response.json()) as Array<{
      symbol?: string;
      lastPrice?: string;
      priceChangePercent?: string;
      highPrice?: string;
      lowPrice?: string;
      quoteVolume?: string;
    }>;
    const tickerBySymbol = new Map(tickers.map((ticker) => [ticker.symbol, ticker]));

    return SUPPORTED_PAIRS.map((pair) => {
      const fallback = fallbackMarkets[pair];
      const ticker = tickerBySymbol.get(pair.replace("/", ""));
      const price = Number(ticker?.lastPrice);
      if (!ticker || !Number.isFinite(price) || price <= 0) {
        return { pair, ...fallback, chartPrices: [], source: "fallback" as const };
      }
      return {
        pair,
        price,
        changePercent: Number(ticker.priceChangePercent) || 0,
        high24h: Number(ticker.highPrice) || price,
        low24h: Number(ticker.lowPrice) || price,
        volume24h: Number(ticker.quoteVolume) || 0,
        chartPrices: [],
        source: "binance" as const,
      };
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
  const symbol = pair.replace("/", "");
  const fallback = fallbackMarkets[pair];
  let price = fallback.price;
  let changePercent = fallback.changePercent;
  let high24h = fallback.high24h;
  let low24h = fallback.low24h;
  let volume24h = fallback.volume24h;
  let receivedTicker = false;
  let chartPrices: number[] = [];

  const requests = await Promise.allSettled([
    fetch(`https://api.binance.com/api/v3/ticker/24hr?symbol=${symbol}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(4000),
    }),
    fetch(
      `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${rangeSettings[range].interval}&limit=${rangeSettings[range].limit}`,
      { cache: "no-store", signal: AbortSignal.timeout(4000) },
    ),
  ]);

  const tickerResult = requests[0];
  if (tickerResult.status === "fulfilled" && tickerResult.value.ok) {
    try {
      const ticker = (await tickerResult.value.json()) as {
        lastPrice?: string;
        priceChangePercent?: string;
        highPrice?: string;
        lowPrice?: string;
        quoteVolume?: string;
      };
      const nextPrice = Number(ticker.lastPrice);
      if (Number.isFinite(nextPrice) && nextPrice > 0) {
        price = nextPrice;
        changePercent = Number(ticker.priceChangePercent) || 0;
        high24h = Number(ticker.highPrice) || price;
        low24h = Number(ticker.lowPrice) || price;
        volume24h = Number(ticker.quoteVolume) || 0;
        receivedTicker = true;
      }
    } catch {
      // Use the built-in paper-market snapshot when the response is malformed.
    }
  }

  const candlesResult = requests[1];
  if (candlesResult.status === "fulfilled" && candlesResult.value.ok) {
    try {
      const candles = (await candlesResult.value.json()) as unknown[][];
      chartPrices = candles
        .map((candle) => Number(candle[4]))
        .filter((value) => Number.isFinite(value) && value > 0);
    } catch {
      // A synthetic but stable curve keeps the dashboard useful offline.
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
    source: receivedTicker ? "binance" : "fallback",
  };
}
