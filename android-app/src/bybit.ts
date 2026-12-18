/**
 * Клиент Bybit API v5 (биржа Derivatives/Spot, основной хост api.bybit.com).
 *
 * Публичные эндпоинты (тикер, свечи, инструменты) — без подписи.
 * Приватные (кошелёк, позиции, ордера) — HMAC-SHA256 подпись по схеме Bybit:
 *   sign = HMAC(secret, timestamp + apiKey + recvWindow + (query | body))
 *
 * Все запросы идут через переданный транспорт (см. transport.ts), поэтому
 * модуль не зависит от способа доступа к сети (нативный мост или fetch).
 */

import type { ChartRange, MarketSnapshot } from "@/lib/market";
import type { Http } from "./transport";

const BASE = "https://api.bybit.com";
const RECV_WINDOW = "5000";

export type BybitCreds = { apiKey: string; apiSecret: string };

export type BybitTicker = {
  price: number;
  changePercent: number;
  high24h: number;
  low24h: number;
  volume24h: number;
};

export type BybitInstrument = {
  qtyStep: number;
  minOrderQty: number;
  tickSize: number;
};

export type BybitPosition = {
  size: number;
  side: "long" | "short" | null;
  entry: number;
  leverage: number;
  unrealizedPnl: number;
};

export type BybitClosedTrade = {
  side: "long" | "short";
  qty: number;
  entry: number;
  exit: number;
  pnl: number;
  createdAt: string;
  createdTimeMs: number;
};

type JsonObject = Record<string, any>;

/** "XAU/USDT" -> "XAUUSDT" */
export function bybitSymbol(pair: string): string {
  return pair.replace("/", "").toUpperCase();
}

/** "XAUUSDT" -> "XAU/USDT" */
export function displayPair(symbol: string): string {
  const upper = symbol.toUpperCase();
  return upper.endsWith("USDT") ? `${upper.slice(0, -4)}/USDT` : upper;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function call(
  http: Http,
  creds: BybitCreds | null,
  method: "GET" | "POST",
  path: string,
  params?: Record<string, string | number | undefined>,
  jsonBody?: JsonObject,
): Promise<JsonObject> {
  const queryParts: string[] = [];
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== "") queryParts.push(`${key}=${value}`);
    }
  }
  // Строго в том порядке, которого требует Bybit: сохраняем порядок ключей.
  const query = queryParts.join("&");
  const url = BASE + path + (query ? `?${query}` : "");
  const body = jsonBody ? JSON.stringify(jsonBody) : "";

  const headers: Record<string, string> = { Accept: "application/json" };
  if (jsonBody) headers["Content-Type"] = "application/json";

  if (creds) {
    const timestamp = Date.now().toString();
    const payload = timestamp + creds.apiKey + RECV_WINDOW + (jsonBody ? body : query);
    headers["X-BAPI-API-KEY"] = creds.apiKey;
    headers["X-BAPI-TIMESTAMP"] = timestamp;
    headers["X-BAPI-RECV-WINDOW"] = RECV_WINDOW;
    headers["X-BAPI-SIGN"] = await hmacHex(creds.apiSecret, payload);
  }

  const response = await http(method, url, {
    body: jsonBody ? body : undefined,
    headers,
  });

  let data: JsonObject;
  try {
    data = JSON.parse(response.text) as JsonObject;
  } catch {
    throw new Error(`Bybit: некорректный ответ сервера (HTTP ${response.status})`);
  }

  if (response.status < 200 || response.status >= 300) {
    throw new Error(
      (typeof data.retMsg === "string" && data.retMsg) || `Bybit: HTTP ${response.status}`,
    );
  }
  if (typeof data.retCode === "number" && data.retCode !== 0) {
    throw new Error(
      (typeof data.retMsg === "string" && data.retMsg) || `Bybit error ${data.retCode}`,
    );
  }
  return (data.result ?? {}) as JsonObject;
}

/* ------------------------------------------------------------------ */
/* Публичные данные                                                    */
/* ------------------------------------------------------------------ */

export async function getTicker(http: Http, symbol: string): Promise<BybitTicker> {
  const result = await call(http, null, "GET", "/v5/market/tickers", {
    category: "linear",
    symbol,
  });
  const ticker = (result.list as JsonObject[] | undefined)?.[0];
  if (!ticker) throw new Error(`Тикер ${symbol} не найден`);
  const price = Number(ticker.lastPrice);
  if (!Number.isFinite(price) || price <= 0) throw new Error(`Нет цены для ${symbol}`);
  return {
    price,
    changePercent: (Number(ticker.price24hPcnt) || 0) * 100,
    high24h: Number(ticker.highPrice24h) || price,
    low24h: Number(ticker.lowPrice24h) || price,
    volume24h: Number(ticker.turnover24h) || 0,
  };
}

const rangeSettings: Record<ChartRange, { interval: string; limit: number }> = {
  "1D": { interval: "30", limit: 48 },
  "1W": { interval: "240", limit: 42 },
  "1M": { interval: "D", limit: 30 },
};

export async function getKlines(
  http: Http,
  symbol: string,
  range: ChartRange,
): Promise<number[]> {
  const settings = rangeSettings[range] ?? rangeSettings["1D"];
  const result = await call(http, null, "GET", "/v5/market/kline", {
    category: "linear",
    symbol,
    interval: settings.interval,
    limit: settings.limit,
  });
  const rows = (result.list as string[][] | undefined) ?? [];
  // Bybit отдаёт свечи от новой к старой — разворачиваем для графика.
  return rows
    .map((row) => Number(row[4]))
    .filter((value) => Number.isFinite(value) && value > 0)
    .reverse();
}

export async function getSnapshot(
  http: Http,
  pair: string,
  range: ChartRange = "1D",
): Promise<MarketSnapshot> {
  const symbol = bybitSymbol(pair);
  const [ticker, closes] = await Promise.all([
    getTicker(http, symbol),
    getKlines(http, symbol, range).catch(() => [] as number[]),
  ]);
  return {
    pair: pair as MarketSnapshot["pair"],
    ...ticker,
    chartPrices: closes.length >= 2 ? closes : [],
    source: "bybit",
  };
}

export function emptySnapshot(pair: string): MarketSnapshot {
  return {
    pair: pair as MarketSnapshot["pair"],
    price: 0,
    changePercent: 0,
    high24h: 0,
    low24h: 0,
    volume24h: 0,
    chartPrices: [],
    source: "fallback",
  };
}

export async function getBoard(http: Http, pairs: string[]): Promise<MarketSnapshot[]> {
  return Promise.all(
    pairs.map((pair) => getSnapshot(http, pair, "1D").catch(() => emptySnapshot(pair))),
  );
}

const instrumentCache = new Map<string, BybitInstrument>();

export async function getInstrument(
  http: Http,
  symbol: string,
): Promise<BybitInstrument> {
  const cached = instrumentCache.get(symbol);
  if (cached) return cached;

  const result = await call(http, null, "GET", "/v5/market/instruments-info", {
    category: "linear",
    symbol,
  });
  const info = (result.list as JsonObject[] | undefined)?.[0];
  if (!info) throw new Error(`Инструмент ${symbol} не найден`);

  const lot = info.lotSizeFilter as JsonObject | undefined;
  const priceFilter = info.priceFilter as JsonObject | undefined;
  const instrument: BybitInstrument = {
    qtyStep: Number(lot?.qtyStep) || 0.001,
    minOrderQty: Number(lot?.minOrderQty) || 0.001,
    tickSize: Number(priceFilter?.tickSize) || 0.01,
  };
  instrumentCache.set(symbol, instrument);
  return instrument;
}

/** Округление количества вниз до шага лота (чтобы не отклонили ордер). */
export function roundQty(qty: number, step: number): number {
  if (!Number.isFinite(qty) || step <= 0) return 0;
  const decimals = (step.toString().split(".")[1] ?? "").length;
  const floored = Math.floor(qty / step + 1e-9) * step;
  return Number(floored.toFixed(decimals));
}

/** Округление цены до размера тика. */
export function roundPrice(price: number, tickSize: number): number {
  if (!Number.isFinite(price) || tickSize <= 0) return price;
  const decimals = (tickSize.toString().split(".")[1] ?? "").length;
  return Number(price.toFixed(decimals));
}

/* ------------------------------------------------------------------ */
/* Приватные данные и торговля                                         */
/* ------------------------------------------------------------------ */

export async function getBalance(
  http: Http,
  creds: BybitCreds,
): Promise<{ equity: number; usdt: number }> {
  const fetchFor = (accountType: string) =>
    call(http, creds, "GET", "/v5/account/wallet-balance", { accountType });

  let result: JsonObject;
  try {
    result = await fetchFor("UNIFIED");
  } catch {
    result = await fetchFor("CONTRACT");
  }

  const account = (result.list as JsonObject[] | undefined)?.[0];
  if (!account) throw new Error("Кошелёк не найден — проверьте API-ключ");

  let equity = Number(account.totalEquity);
  const coins = (account.coins as JsonObject[] | undefined) ?? [];
  const usdtCoin = coins.find((coin) => coin.coin === "USDT");
  const usdt = Number(usdtCoin?.equity ?? usdtCoin?.walletBalance ?? usdtCoin?.cashBalance);

  if (!Number.isFinite(equity) || equity <= 0) {
    equity = Number.isFinite(usdt) ? usdt : 0;
  }
  if (!Number.isFinite(equity)) {
    throw new Error("Не удалось прочитать баланс кошелька");
  }
  return { equity, usdt: Number.isFinite(usdt) ? usdt : equity };
}

/**
 * Позиции обеих сторон (режим хедж): в one-way Bybit возвращает одну запись,
 * в BothSide — отдельно лонг и шорт.
 */
export async function getPositions(
  http: Http,
  creds: BybitCreds,
  symbol: string,
): Promise<{ long: BybitPosition | null; short: BybitPosition | null }> {
  const result = await call(http, creds, "GET", "/v5/position/list", {
    category: "linear",
    symbol,
  });
  const rows = (result.list as JsonObject[] | undefined) ?? [];

  const pick = (orderSide: "Buy" | "Sell"): BybitPosition | null => {
    const row = rows.find((item) => item.side === orderSide);
    const size = Number(row?.size ?? 0);
    if (!row || !Number.isFinite(size) || size <= 0) return null;
    return {
      size,
      side: orderSide === "Buy" ? "long" : "short",
      entry: Number(row.avgPrice) || 0,
      leverage: Number(row.leverage) || 0,
      unrealizedPnl: Number(row.unrealisedPnl) || 0,
    };
  };

  return { long: pick("Buy"), short: pick("Sell") };
}

/** Переключение аккаунта в режим хедж (BothSide) — нужно для пирамиды 5+5. */
export async function switchToHedgeMode(
  http: Http,
  creds: BybitCreds,
): Promise<void> {
  try {
    await call(http, creds, "POST", "/v5/account/switch-position-mode", undefined, {
      positionMode: "BothSide",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (!message.toLowerCase().includes("not modified")) throw error;
  }
}

export type PendingLimit = {
  orderId: string;
  side: "long" | "short";
  price: number;
  qty: number;
};

/** Открытые лимитные ордера символа (слои пирамиды; reduceOnly-закрытия не считаем). */
export async function getPendingLimits(
  http: Http,
  creds: BybitCreds,
  symbol: string,
): Promise<PendingLimit[]> {
  const result = await call(http, creds, "GET", "/v5/order/realtime", {
    category: "linear",
    symbol,
    orderType: "Limit",
    limit: 50,
  });
  const rows = (result.list as JsonObject[] | undefined) ?? [];
  return rows
    .filter((row) => !row.reduceOnly)
    .map((row) => ({
      orderId: String(row.orderId ?? ""),
      side: row.side === "Buy" ? ("long" as const) : ("short" as const),
      price: Number(row.price) || 0,
      qty: Number(row.qty) || 0,
    }))
    .filter((order) => order.orderId && order.price > 0 && order.qty > 0);
}

export async function placeLimitOrder(
  http: Http,
  creds: BybitCreds,
  order: {
    symbol: string;
    direction: "long" | "short";
    price: number;
    qty: number;
    positionIdx?: number;
  },
): Promise<void> {
  await call(http, creds, "POST", "/v5/order/create", undefined, {
    category: "linear",
    symbol: order.symbol,
    side: order.direction === "long" ? "Buy" : "Sell",
    orderType: "Limit",
    price: String(order.price),
    qty: String(order.qty),
    timeInForce: "GTC",
    ...(order.positionIdx !== undefined ? { positionIdx: order.positionIdx } : {}),
  });
}

/** Отменяет лимитные ордера символа (слои пирамиды); TP/SL позиций не трогает. */
export async function cancelAllPending(
  http: Http,
  creds: BybitCreds,
  symbol: string,
): Promise<void> {
  try {
    await call(http, creds, "POST", "/v5/order/cancel-all", undefined, {
      category: "linear",
      symbol,
      orderFilter: "Order",
    });
  } catch {
    // Открытых ордеров и так нет.
  }
}

/** TP/SL на уровне позиции (переживает частичные исполнения слоёв). */
export async function setPositionTradingStop(
  http: Http,
  creds: BybitCreds,
  order: {
    symbol: string;
    side: "long" | "short";
    takeProfit: number;
    stopLoss: number;
    positionIdx?: number;
  },
): Promise<void> {
  await call(http, creds, "POST", "/v5/position/trading-stop", undefined, {
    category: "linear",
    symbol: order.symbol,
    takeProfit: String(order.takeProfit),
    stopLoss: String(order.stopLoss),
    tpTriggerBy: "MarkPrice",
    slTriggerBy: "MarkPrice",
    positionIdx: order.positionIdx ?? 0,
  });
}

export async function getPositionMode(
  http: Http,
  creds: BybitCreds,
): Promise<"one-way" | "hedge"> {
  const result = await call(http, creds, "GET", "/v5/account/position-mode");
  return result.positionMode === "BothSide" ? "hedge" : "one-way";
}

function parseClosedRow(row: JsonObject): BybitClosedTrade {
  const createdAt = Number(row.createdTime);
  return {
    side: row.side === "Buy" ? "long" : "short",
    qty: Number(row.qty) || 0,
    entry: Number(row.avgEntryPrice) || 0,
    exit: Number(row.avgExitPrice) || 0,
    pnl: Number(row.closedPnl) || 0,
    createdAt: Number.isFinite(createdAt)
      ? new Date(createdAt).toISOString()
      : new Date().toISOString(),
    createdTimeMs: Number.isFinite(createdAt) ? createdAt : Date.now(),
  };
}

export async function getClosedTrades(
  http: Http,
  creds: BybitCreds,
  symbol: string,
  limit = 10,
): Promise<BybitClosedTrade[]> {
  const result = await call(http, creds, "GET", "/v5/position/closed-pnl", {
    category: "linear",
    symbol,
    limit,
  });
  const rows = (result.list as JsonObject[] | undefined) ?? [];
  return rows.map(parseClosedRow);
}

export async function getLatestClosedTrade(
  http: Http,
  creds: BybitCreds,
  symbol: string,
): Promise<BybitClosedTrade | null> {
  const rows = await getClosedTrades(http, creds, symbol, 1);
  return rows[0] ?? null;
}

/** Проверка ключей: баланс + режим позиций. Вызывается при включении live-режима. */
export async function verifyKeys(
  http: Http,
  creds: BybitCreds,
): Promise<{ equity: number; positionMode: "one-way" | "hedge" }> {
  const [balance, positionMode] = await Promise.all([
    getBalance(http, creds),
    getPositionMode(http, creds),
  ]);
  return { equity: balance.equity, positionMode };
}

/** Best-effort: ставим плечо 1x, чтобы размер позиции соответствовал «бюджету сделки». */
export async function trySetLeverage1x(
  http: Http,
  creds: BybitCreds,
  symbol: string,
): Promise<void> {
  try {
    await call(http, creds, "POST", "/v5/position/set-leverage", undefined, {
      category: "linear",
      symbol,
      buyLeverage: "1",
      sellLeverage: "1",
    });
  } catch {
    // Уже 1x, есть открытая позиция или ограничения аккаунта — не блокируем сделку.
  }
}

export type EntryOrder = {
  symbol: string;
  direction: "long" | "short";
  qty: number;
  takeProfit: number;
  stopLoss: number;
  positionIdx?: number;
};

export async function placeEntryOrder(
  http: Http,
  creds: BybitCreds,
  order: EntryOrder,
): Promise<void> {
  await call(http, creds, "POST", "/v5/order/create", undefined, {
    category: "linear",
    symbol: order.symbol,
    side: order.direction === "long" ? "Buy" : "Sell",
    orderType: "Market",
    qty: String(order.qty),
    takeProfit: String(order.takeProfit),
    stopLoss: String(order.stopLoss),
    tpTriggerBy: "MarkPrice",
    slTriggerBy: "MarkPrice",
    ...(order.positionIdx !== undefined ? { positionIdx: order.positionIdx } : {}),
  });
}

export async function closePositionOrder(
  http: Http,
  creds: BybitCreds,
  order: { symbol: string; qty: number; side: "long" | "short"; positionIdx?: number },
): Promise<void> {
  await call(http, creds, "POST", "/v5/order/create", undefined, {
    category: "linear",
    symbol: order.symbol,
    side: order.side === "long" ? "Sell" : "Buy",
    orderType: "Market",
    qty: String(order.qty),
    reduceOnly: true,
    ...(order.positionIdx !== undefined ? { positionIdx: order.positionIdx } : {}),
  });
}

/** Индекс позиции для hedge-режима (one-way — без поля positionIdx). */
export function positionIdxFor(
  mode: "one-way" | "hedge",
  direction: "long" | "short",
): number | undefined {
  if (mode !== "hedge") return undefined;
  return direction === "long" ? 1 : 2;
}
