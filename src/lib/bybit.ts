import { createHmac, randomUUID } from "node:crypto";

export const BYBIT_MAINNET = "https://api.bybit.com";
export const BYBIT_TESTNET = "https://api-testnet.bybit.com";

/**
 * Выбор сети Bybit. По умолчанию, если реальная торговля включена, используется
 * тестнет (безопасно); для бумажного режима — основная сеть (реальные котировки).
 */
export function bybitTestnet(): boolean {
  if (process.env.BYBIT_TESTNET === "true") return true;
  if (process.env.BYBIT_TESTNET === "false") return false;
  return process.env.BYBIT_ENABLED === "true";
}

export function bybitBaseUrl(): string {
  if (process.env.BYBIT_BASE_URL) return process.env.BYBIT_BASE_URL;
  return bybitTestnet() ? BYBIT_TESTNET : BYBIT_MAINNET;
}

export type LiveTradingStatus = {
  enabled: boolean;
  configured: boolean;
  testnet: boolean;
  reason: string | null;
};

export function getLiveTradingStatus(): LiveTradingStatus {
  const apiKey = process.env.BYBIT_API_KEY;
  const apiSecret = process.env.BYBIT_API_SECRET;
  const configured = Boolean(apiKey && apiSecret);
  const requested = process.env.BYBIT_ENABLED === "true";
  const testnet = bybitTestnet();
  const enabled = requested && configured;

  let reason: string | null = null;
  if (!requested) reason = "BYBIT_ENABLED не задан — включён безопасный paper-режим";
  else if (!configured) reason = "не заданы BYBIT_API_KEY/BYBIT_API_SECRET";

  return { enabled, configured, testnet, reason };
}

export function newOrderLinkId(): string {
  // Bybit ограничивает длину orderLinkId (до 36 символов).
  return `pulse-${randomUUID().replace(/-/g, "").slice(0, 20)}`;
}

let timeOffset: number | null = null;

/** Метка времени Bybit (в мс) с коррекцией по серверному времени биржи. */
async function getServerTimestamp(): Promise<number> {
  if (timeOffset === null) {
    try {
      const response = await fetch(`${bybitBaseUrl()}/v5/market/time`, {
        cache: "no-store",
        signal: AbortSignal.timeout(4000),
      });
      const payload = (await response.json()) as { result?: { timeSecond?: string } };
      const serverMs = Number(payload.result?.timeSecond) * 1000;
      timeOffset = Number.isFinite(serverMs) && serverMs > 0 ? serverMs - Date.now() : 0;
    } catch {
      timeOffset = 0;
    }
  }
  return Date.now() + timeOffset;
}

type BybitResponse = {
  retCode?: number;
  retMsg?: string;
  result?: unknown;
};

async function signAndFetch(path: string, method: "GET" | "POST", body?: object): Promise<BybitResponse> {
  const apiKey = process.env.BYBIT_API_KEY;
  const apiSecret = process.env.BYBIT_API_SECRET;
  if (!apiKey || !apiSecret) {
    throw new Error("API-ключи Bybit не настроены");
  }

  const timestamp = String(await getServerTimestamp());
  const recvWindow = "5000";
  const payload = method === "POST" ? JSON.stringify(body ?? {}) : path.split("?")[1] ?? "";
  const signature = createHmac("sha256", apiSecret)
    .update(timestamp + apiKey + recvWindow + payload)
    .digest("hex");

  const headers: Record<string, string> = {
    "X-BAPI-API-KEY": apiKey,
    "X-BAPI-SIGN": signature,
    "X-BAPI-TIMESTAMP": timestamp,
    "X-BAPI-RECV-WINDOW": recvWindow,
    "X-BAPI-SIGN-TYPE": "2",
  };

  const response = await fetch(`${bybitBaseUrl()}${path}`, {
    method,
    headers,
    body: method === "POST" ? payload : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });

  const payloadJson = (await response.json()) as BybitResponse;
  if (!response.ok || payloadJson.retCode !== 0) {
    throw new Error(`Bybit ${method} ${path}: ${payloadJson.retMsg ?? `HTTP ${response.status}`}`);
  }
  return payloadJson;
}

export type OrderExecution = {
  orderId: string;
  symbol: string;
  side: "Buy" | "Sell";
  quantity: number;
  price: number;
  amount: number;
  orderLinkId: string;
};

type PlaceOrderParams = {
  symbol: string;
  side: "Buy" | "Sell";
  /** Для Buy — объём в USDT (quoteAmount), для Sell — количество базовой монеты. */
  qty: string;
  quoteAmount?: boolean;
  orderLinkId: string;
};

export async function placeSpotMarketOrder(params: PlaceOrderParams): Promise<OrderExecution> {
  const body: Record<string, unknown> = {
    category: "spot",
    symbol: params.symbol,
    side: params.side,
    orderType: "Market",
    qty: params.qty,
    orderLinkId: params.orderLinkId,
  };
  if (params.quoteAmount) body.marketUnit = "quoteCoin";

  const created = await signAndFetch("/v5/order/create", "POST", body);
  const order = (created.result ?? {}) as { orderId?: string; qty?: string };
  const orderId = order.orderId ?? "";
  if (!orderId) throw new Error("Bybit не вернул orderId");

  // Для рыночной заявки уточняем исполненную цену и количество.
  let quantity = Number(params.qty);
  let price = 0;
  try {
    const realtime = await signAndFetch(`/v5/order/realtime?category=spot&orderId=${encodeURIComponent(orderId)}`, "GET");
    const list = (realtime.result as { list?: Array<Record<string, string>> } | undefined)?.list ?? [];
    const details = list[0] ?? {};
    const execQty = Number(details.cumExecQty);
    const avgPrice = Number(details.avgPrice);
    if (Number.isFinite(execQty) && execQty > 0) quantity = execQty;
    if (Number.isFinite(avgPrice) && avgPrice > 0) price = avgPrice;
  } catch {
    // Если уточнение недоступно, используем расчётные значения.
  }

  return {
    orderId,
    symbol: params.symbol,
    side: params.side,
    quantity,
    price,
    amount: quantity * price,
    orderLinkId: params.orderLinkId,
  };
}
