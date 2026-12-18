/**
 * Автономный слой «API» для Android-приложения PULSE.
 *
 * Интерфейс (trading-dashboard.tsx) не изменён по контракту: он, как и в
 * оригинальном Next.js-проекте, обращается к /api/dashboard, /api/bot и
 * /api/bot/tick. Здесь эти маршруты реализованы прямо в WebView:
 *
 *  - режим paper (по умолчанию): логика и хранение — как в оригинальном
 *    Next.js-проекте, рыночные данные — Binance (общий модуль market.ts);
 *  - режим live: реальная торговля на Bybit (API v5) — котировки, позиции,
 *    ордера и TP/SL; состояние синхронизируется с биржей, ключи API хранятся
 *    только в localStorage устройства.
 */

import {
  SUPPORTED_PAIRS,
  getMarketBoard,
  getMarketSnapshot,
  type ChartRange,
  type TradingPair,
} from "@/lib/market";
import * as bybit from "./bybit";
import { httpRequest } from "./transport";

type OpenTrade = {
  symbol: string;
  direction: "long" | "short";
  qty: number;
  entry: number;
  openedAt: string;
};

type PersistedSettings = {
  status: string;
  pair: string;
  strategy: string;
  riskProfile: string;
  budget: number;
  capital: number;
  availableBalance: number;
  positionQuantity: number;
  entryPrice: number;
  realizedPnl: number;
  totalTrades: number;
  winningTrades: number;
  lastTradeAt: string | null;
  updatedAt: string;
  // v1.1 — live-режим Bybit
  mode: "paper" | "live";
  tradeSide: "long" | "short" | "both";
  watchlist: string[];
  apiKey: string;
  apiSecret: string;
  positionMode: "one-way" | "hedge";
  liveActivated: boolean;
  openTrade: OpenTrade | null;
};

type PersistedTrade = {
  id: number;
  side: string;
  pair: string;
  price: number;
  quantity: number;
  amount: number;
  pnl: number;
  strategy: string;
  createdAt: string;
};

type BotRequestBody = Record<string, unknown>;

type LocalResponse = { status?: number; body: unknown };

const SETTINGS_KEY = "pulse.bot.settings";
const TRADES_KEY = "pulse.bot.trades";
const MAX_STORED_TRADES = 500;
const DEFAULT_WATCHLIST = ["XAU/USDT", "BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT"];

const strategies = ["momentum", "mean_reversion", "breakout"] as const;
const riskProfiles = ["conservative", "balanced", "aggressive"] as const;
const supportedRanges: ChartRange[] = ["1D", "1W", "1M"];

const riskThresholds = {
  conservative: { takeProfit: 0.008, stopLoss: 0.006 },
  balanced: { takeProfit: 0.014, stopLoss: 0.01 },
  aggressive: { takeProfit: 0.024, stopLoss: 0.016 },
} as const;

function defaultSettings(): PersistedSettings {
  return {
    status: "stopped",
    pair: "BTC/USDT",
    strategy: "momentum",
    riskProfile: "balanced",
    budget: 2500,
    capital: 10000,
    availableBalance: 10000,
    positionQuantity: 0,
    entryPrice: 0,
    realizedPnl: 0,
    totalTrades: 0,
    winningTrades: 0,
    lastTradeAt: null,
    updatedAt: new Date().toISOString(),
    mode: "paper",
    tradeSide: "long",
    watchlist: [...DEFAULT_WATCHLIST],
    apiKey: "",
    apiSecret: "",
    positionMode: "one-way",
    liveActivated: false,
    openTrade: null,
  };
}

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Хранилище недоступно — данные живут только до перезагрузки приложения.
  }
}

function loadSettings(): PersistedSettings {
  const stored = readStorage<Partial<PersistedSettings> | null>(SETTINGS_KEY, null);
  return { ...defaultSettings(), ...(stored ?? {}) };
}

function saveSettings(settings: PersistedSettings): void {
  writeStorage(SETTINGS_KEY, settings);
}

function loadTrades(): PersistedTrade[] {
  const stored = readStorage<PersistedTrade[]>(TRADES_KEY, []);
  return Array.isArray(stored) ? stored : [];
}

function saveTrades(trades: PersistedTrade[]): void {
  writeStorage(TRADES_KEY, trades.slice(0, MAX_STORED_TRADES));
}

function pushTrade(trade: Omit<PersistedTrade, "id">): void {
  const trades = loadTrades();
  const nextId = (trades[0]?.id ?? 0) + 1;
  trades.unshift({ id: nextId, ...trade });
  saveTrades(trades);
}

/** Как money() в оригинале: округление до копеек, но храним числом. */
function money(value: number): number {
  return Number(value.toFixed(2));
}

function credsOf(settings: PersistedSettings): bybit.BybitCreds | null {
  return settings.apiKey && settings.apiSecret
    ? { apiKey: settings.apiKey, apiSecret: settings.apiSecret }
    : null;
}

const PAIR_PATTERN = /^[A-Z0-9]{2,15}\/[A-Z0-9]{2,15}$/;

function normalizePair(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toUpperCase().replace(/\s+/g, "");
  return PAIR_PATTERN.test(normalized) ? normalized : null;
}

function normalizeWatchlist(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const out: string[] = [];
  for (const item of value) {
    const pair = normalizePair(item);
    if (!pair) return null;
    if (!out.includes(pair)) out.push(pair);
  }
  if (out.length === 0 || out.length > 12) return null;
  return out;
}

function isSupportedPair(value: unknown): value is TradingPair {
  return typeof value === "string" && (SUPPORTED_PAIRS as readonly string[]).includes(value);
}

function errorBody(message: string, status: number): LocalResponse {
  return { status, body: { error: message } };
}

function resolvePair(settings: PersistedSettings): string {
  if (isSupportedPair(settings.pair)) return settings.pair;
  if (PAIR_PATTERN.test(settings.pair)) return settings.pair;
  return settings.watchlist[0] ?? "BTC/USDT";
}

function resolveRange(searchParams: URLSearchParams): ChartRange {
  const requested = searchParams.get("range") as ChartRange | null;
  return requested && supportedRanges.includes(requested) ? requested : "1D";
}

/* ------------------------------------------------------------------ */
/* GET /api/dashboard                                                  */
/* ------------------------------------------------------------------ */

async function handleDashboard(searchParams: URLSearchParams): Promise<LocalResponse> {
  const settings = loadSettings();

  if (settings.mode === "live") {
    const creds = credsOf(settings);
    if (!creds) {
      return errorBody("Добавьте API-ключ и секрет Bybit в настройках", 400);
    }
    try {
      return await handleLiveDashboard(settings, creds, searchParams);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Ошибка подключения к Bybit";
      return errorBody(message, 500);
    }
  }

  const pair: TradingPair = isSupportedPair(settings.pair) ? settings.pair : "BTC/USDT";
  const range = resolveRange(searchParams);

  const [market, markets] = await Promise.all([
    getMarketSnapshot(pair, range),
    getMarketBoard(),
  ]);

  const recentTrades = loadTrades().slice(0, 12);
  const quantity = settings.positionQuantity;
  const entryPrice = settings.entryPrice;
  const realizedPnl = settings.realizedPnl;
  const availableBalance = settings.availableBalance;
  const unrealizedPnl = quantity > 0 ? (market.price - entryPrice) * quantity : 0;
  const equity = availableBalance + quantity * market.price;

  return {
    body: {
      settings: {
        status: settings.status,
        pair,
        strategy: settings.strategy,
        riskProfile: settings.riskProfile,
        budget: settings.budget,
        capital: settings.capital,
        availableBalance,
        positionQuantity: quantity,
        entryPrice,
        lastTradeAt: settings.lastTradeAt,
        mode: settings.mode,
        tradeSide: settings.tradeSide,
        watchlist: settings.watchlist,
        hasApiKey: Boolean(settings.apiKey),
        positionSide: quantity > 0 ? "long" : null,
      },
      market,
      markets,
      trades: recentTrades,
      summary: {
        equity,
        realizedPnl,
        unrealizedPnl,
        totalPnl: realizedPnl + unrealizedPnl,
        totalTrades: settings.totalTrades,
        winningTrades: settings.winningTrades,
        winRate:
          settings.totalTrades > 0 ? (settings.winningTrades / settings.totalTrades) * 100 : 0,
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* Live: сводка по данным Bybit                                         */
/* ------------------------------------------------------------------ */

async function handleLiveDashboard(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  searchParams: URLSearchParams,
): Promise<LocalResponse> {
  const pair = resolvePair(settings);
  const range = resolveRange(searchParams);
  const symbol = bybit.bybitSymbol(pair);

  const [market, markets, position, balance] = await Promise.all([
    bybit.getSnapshot(httpRequest, pair, range),
    bybit.getBoard(httpRequest, settings.watchlist),
    bybit.getPosition(httpRequest, creds, symbol),
    bybit.getBalance(httpRequest, creds),
  ]);

  // Синхронизация: позиция могла закрыться на бирже (TP/SL) или в приложении Bybit.
  const openTrade = settings.openTrade;
  if (openTrade && position.size <= 0) {
    const closed = await fetchClosedWithRetry(creds, symbol);
    const pnl = closed?.pnl ?? 0;
    const exitPrice = closed?.exit || openTrade.entry;
    const qty = closed?.qty || openTrade.qty;
    const createdAt = closed?.createdAt ?? new Date().toISOString();

    settings.realizedPnl = money(settings.realizedPnl + pnl);
    settings.totalTrades += 1;
    settings.winningTrades += pnl > 0 ? 1 : 0;
    settings.lastTradeAt = createdAt;
    settings.openTrade = null;
    settings.updatedAt = createdAt;
    saveSettings(settings);
    pushTrade({
      side: openTrade.direction === "short" ? "BUY" : "SELL",
      pair,
      price: exitPrice,
      quantity: qty,
      amount: money(qty * exitPrice),
      pnl: money(pnl),
      strategy: settings.strategy,
      createdAt,
    });
  } else if (!settings.openTrade && position.size > 0) {
    // Позиция есть, но не записана локально (например, открыта в Bybit вручную).
    settings.openTrade = {
      symbol,
      direction: position.side ?? "long",
      qty: position.size,
      entry: position.entry,
      openedAt: new Date().toISOString(),
    };
    settings.updatedAt = new Date().toISOString();
    saveSettings(settings);
  }

  const recentTrades = loadTrades().slice(0, 12);
  const quantity = position.size;
  const equity = balance.equity;
  const unrealizedPnl = position.unrealizedPnl;

  return {
    body: {
      settings: {
        status: settings.status,
        pair,
        strategy: settings.strategy,
        riskProfile: settings.riskProfile,
        budget: settings.budget,
        capital: settings.capital,
        availableBalance: equity,
        positionQuantity: quantity,
        entryPrice: position.entry || 0,
        lastTradeAt: settings.lastTradeAt,
        mode: settings.mode,
        tradeSide: settings.tradeSide,
        watchlist: settings.watchlist,
        hasApiKey: Boolean(settings.apiKey),
        positionSide: quantity > 0 ? position.side ?? "long" : null,
      },
      market,
      markets,
      trades: recentTrades,
      summary: {
        equity,
        realizedPnl: settings.realizedPnl,
        unrealizedPnl,
        totalPnl: settings.realizedPnl + unrealizedPnl,
        totalTrades: settings.totalTrades,
        winningTrades: settings.winningTrades,
        winRate:
          settings.totalTrades > 0 ? (settings.winningTrades / settings.totalTrades) * 100 : 0,
      },
    },
  };
}

async function fetchClosedWithRetry(
  creds: bybit.BybitCreds,
  symbol: string,
): Promise<bybit.BybitClosedTrade | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const closed = await bybit
      .getLatestClosedTrade(httpRequest, creds, symbol)
      .catch(() => null);
    if (closed) return closed;
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* POST /api/bot                                                       */
/* ------------------------------------------------------------------ */

async function handleBot(payload: BotRequestBody): Promise<LocalResponse> {
  const action = payload.action;
  const settings = loadSettings();

  if (action === "start" || action === "stop") {
    if (action === "start" && settings.mode === "live") {
      const creds = credsOf(settings);
      if (!creds) {
        return errorBody("Добавьте API-ключ и секрет Bybit перед запуском", 400);
      }
      try {
        const verified = await bybit.verifyKeys(httpRequest, creds);
        settings.positionMode = verified.positionMode;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Ошибка проверки ключа";
        return errorBody(`Bybit: ${message}`, 400);
      }
    }
    settings.status = action === "start" ? "running" : "stopped";
    settings.updatedAt = new Date().toISOString();
    saveSettings(settings);
    return { body: { ok: true, status: settings.status } };
  }

  if (action !== "configure") {
    return errorBody("Неизвестная команда", 400);
  }

  let nextMode = settings.mode;
  let nextApiKey = settings.apiKey;
  let nextApiSecret = settings.apiSecret;
  let nextPositionMode = settings.positionMode;
  let nextCapital: number | null = null;
  let nextWatchlist = settings.watchlist;

  // Ключи API (сохраняются сразу; проверка — при включении live-режима).
  if (payload.apiKey !== undefined) {
    if (typeof payload.apiKey !== "string" || payload.apiKey.length > 256) {
      return errorBody("Некорректный API-ключ", 400);
    }
    nextApiKey = payload.apiKey.trim();
  }
  if (payload.apiSecret !== undefined) {
    if (typeof payload.apiSecret !== "string" || payload.apiSecret.length > 256) {
      return errorBody("Некорректный секрет API", 400);
    }
    nextApiSecret = payload.apiSecret.trim();
  }

  // Режим: live требует действующих ключей (проверяем через Bybit).
  if (payload.mode !== undefined) {
    if (payload.mode !== "paper" && payload.mode !== "live") {
      return errorBody("Неизвестный режим торговли", 400);
    }
    nextMode = payload.mode;
    if (nextMode === "live") {
      if (!nextApiKey || !nextApiSecret) {
        return errorBody("Для live-режима нужны API-ключ и секрет Bybit", 400);
      }
      try {
        const verified = await bybit.verifyKeys(httpRequest, {
          apiKey: nextApiKey,
          apiSecret: nextApiSecret,
        });
        nextPositionMode = verified.positionMode;
        if (!settings.liveActivated) {
          nextCapital = money(verified.equity);
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "проверка не пройдена";
        return errorBody(`Bybit: ${message}`, 400);
      }
    }
  }

  if (payload.tradeSide !== undefined) {
    if (
      payload.tradeSide !== "long" &&
      payload.tradeSide !== "short" &&
      payload.tradeSide !== "both"
    ) {
      return errorBody("Неизвестное направление сделок", 400);
    }
    settings.tradeSide = payload.tradeSide;
  }

  if (payload.watchlist !== undefined) {
    const normalized = normalizeWatchlist(payload.watchlist);
    if (!normalized) {
      return errorBody("Список пар некорректен: до 12 пар вида XAU/USDT", 400);
    }
    nextWatchlist = normalized;
  }

  if (payload.pair !== undefined) {
    const pair = normalizePair(payload.pair);
    if (!pair) {
      return errorBody("Выберите поддерживаемую торговую пару", 400);
    }
    const effectiveMode = nextMode;
    if (effectiveMode === "paper" && !isSupportedPair(pair)) {
      return errorBody(
        "В бумажном режиме доступны BTC, ETH, SOL и BNB. Для золота и других пар включите live-режим Bybit",
        400,
      );
    }
    const hasOpenPosition = settings.positionQuantity > 0 || settings.openTrade !== null;
    if (hasOpenPosition && pair !== settings.pair) {
      return errorBody("Закройте открытую позицию перед сменой пары", 409);
    }
    settings.pair = pair;
  }

  if (payload.strategy !== undefined) {
    if (
      typeof payload.strategy !== "string" ||
      !(strategies as readonly string[]).includes(payload.strategy)
    ) {
      return errorBody("Неизвестная стратегия", 400);
    }
    settings.strategy = payload.strategy;
  }

  if (payload.riskProfile !== undefined) {
    if (
      typeof payload.riskProfile !== "string" ||
      !(riskProfiles as readonly string[]).includes(payload.riskProfile)
    ) {
      return errorBody("Неизвестный уровень риска", 400);
    }
    settings.riskProfile = payload.riskProfile;
  }

  if (payload.budget !== undefined) {
    const budget = Number(payload.budget);
    if (!Number.isFinite(budget) || budget < 100 || budget > 5000) {
      return errorBody("Размер сделки должен быть от $100 до $5 000", 400);
    }
    settings.budget = Number(budget.toFixed(2));
  }

  // Торговая пара всегда входит в список обзора.
  if (!nextWatchlist.includes(settings.pair)) {
    if (nextWatchlist.length >= 12) {
      return errorBody("Торговая пара не входит в список: удалите лишние пары", 400);
    }
    nextWatchlist = [...nextWatchlist, settings.pair];
  }

  settings.mode = nextMode;
  settings.apiKey = nextApiKey;
  settings.apiSecret = nextApiSecret;
  settings.positionMode = nextPositionMode;
  settings.watchlist = nextWatchlist;
  if (nextCapital !== null) {
    settings.capital = nextCapital;
    settings.liveActivated = true;
  }
  settings.updatedAt = new Date().toISOString();
  saveSettings(settings);
  return { body: { ok: true } };
}

/* ------------------------------------------------------------------ */
/* POST /api/bot/tick                                                  */
/* ------------------------------------------------------------------ */

async function handleTick(payload: BotRequestBody): Promise<LocalResponse> {
  const action = payload.action;
  const settings = loadSettings();

  if (settings.mode === "live") {
    const creds = credsOf(settings);
    if (!creds) {
      return errorBody("Добавьте API-ключ и секрет Bybit в настройках", 400);
    }
    try {
      return await handleLiveTick(settings, creds, action);
    } catch (error) {
      const message = error instanceof Error ? error.message : "ошибка запроса к Bybit";
      return errorBody(`Bybit: ${message}`, 500);
    }
  }

  const pair: TradingPair = isSupportedPair(settings.pair) ? settings.pair : "BTC/USDT";
  const market = await getMarketSnapshot(pair, "1D");
  const now = new Date();
  const quantity = settings.positionQuantity;
  const entryPrice = settings.entryPrice;
  const availableBalance = settings.availableBalance;
  const thresholds =
    riskThresholds[settings.riskProfile as keyof typeof riskThresholds] ?? riskThresholds.balanced;
  const strategyTarget =
    settings.strategy === "mean_reversion" ? 0.72 : settings.strategy === "breakout" ? 1.3 : 1;
  const takeProfit = thresholds.takeProfit * strategyTarget;
  const stopLoss =
    thresholds.stopLoss * (settings.strategy === "mean_reversion" ? 0.8 : 1);

  if (action !== "close" && settings.status !== "running") {
    return {
      body: { ok: true, trade: null, marketPrice: market.price, reason: "stopped" },
    };
  }

  if (action === "close" && quantity <= 0) {
    return {
      body: { ok: true, trade: null, marketPrice: market.price, reason: "no-position" },
    };
  }

  const shouldClose =
    action === "close" ||
    (quantity > 0 &&
      ((market.price - entryPrice) / entryPrice >= takeProfit ||
        (market.price - entryPrice) / entryPrice <= -stopLoss));

  if (quantity > 0 && shouldClose) {
    const amount = market.price * quantity;
    const pnl = (market.price - entryPrice) * quantity;
    const createdAt = now.toISOString();

    settings.availableBalance = money(availableBalance + amount);
    settings.positionQuantity = 0;
    settings.entryPrice = 0;
    settings.realizedPnl = money(settings.realizedPnl + pnl);
    settings.totalTrades += 1;
    settings.winningTrades += pnl > 0 ? 1 : 0;
    settings.lastTradeAt = createdAt;
    settings.updatedAt = createdAt;
    saveSettings(settings);
    pushTrade({
      side: "SELL",
      pair,
      price: market.price,
      quantity,
      amount: money(amount),
      pnl: money(pnl),
      strategy: settings.strategy,
      createdAt,
    });

    return {
      body: {
        ok: true,
        trade: { side: "SELL", pair, price: market.price, quantity, amount, pnl, createdAt },
        marketPrice: market.price,
        reason: action === "close" ? "manual-close" : "risk-target",
      },
    };
  }

  if (quantity > 0) {
    return { body: { ok: true, trade: null, marketPrice: market.price, reason: "holding" } };
  }

  const cooldownMs = 20_000;
  if (
    settings.lastTradeAt &&
    now.getTime() - new Date(settings.lastTradeAt).getTime() < cooldownMs
  ) {
    return { body: { ok: true, trade: null, marketPrice: market.price, reason: "cooldown" } };
  }

  const orderAmount = Math.min(settings.budget, availableBalance);
  if (orderAmount < 25) {
    return { body: { ok: true, trade: null, marketPrice: market.price, reason: "low-balance" } };
  }

  const boughtQuantity = orderAmount / market.price;
  const createdAt = now.toISOString();

  settings.availableBalance = money(availableBalance - orderAmount);
  settings.positionQuantity = Number(boughtQuantity.toFixed(12));
  settings.entryPrice = Number(market.price.toFixed(8));
  settings.totalTrades += 1;
  settings.lastTradeAt = createdAt;
  settings.updatedAt = createdAt;
  saveSettings(settings);
  pushTrade({
    side: "BUY",
    pair,
    price: Number(market.price.toFixed(8)),
    quantity: Number(boughtQuantity.toFixed(12)),
    amount: money(orderAmount),
    pnl: 0,
    strategy: settings.strategy,
    createdAt,
  });

  return {
    body: {
      ok: true,
      trade: {
        side: "BUY",
        pair,
        price: market.price,
        quantity: boughtQuantity,
        amount: orderAmount,
        pnl: 0,
        createdAt,
      },
      marketPrice: market.price,
      reason: "signal-entry",
    },
  };
}

/* ------------------------------------------------------------------ */
/* Live: реальные ордера на Bybit                                       */
/* ------------------------------------------------------------------ */

function thresholdsFor(settings: PersistedSettings) {
  const base =
    riskThresholds[settings.riskProfile as keyof typeof riskThresholds] ?? riskThresholds.balanced;
  const strategyTarget =
    settings.strategy === "mean_reversion" ? 0.72 : settings.strategy === "breakout" ? 1.3 : 1;
  return {
    takeProfit: base.takeProfit * strategyTarget,
    stopLoss: base.stopLoss * (settings.strategy === "mean_reversion" ? 0.8 : 1),
  };
}

/**
 * Фильтр входа: по последним свечам определяем направление и решаем,
 * стоит ли открывать сделку (защита от халатного частого входа в live-режиме).
 */
async function entrySignal(
  settings: PersistedSettings,
  symbol: string,
): Promise<"long" | "short" | null> {
  const closes = await bybit.getKlines(httpRequest, symbol, "1D").catch(() => [] as number[]);
  if (closes.length < 4) return null;
  const last = closes[closes.length - 1];
  const reference = closes[Math.max(0, closes.length - 7)];
  const momentum = reference > 0 ? (last - reference) / reference : 0;

  let direction: "long" | "short";
  if (settings.strategy === "breakout") {
    if (Math.abs(momentum) < 0.0015) return null;
    direction = momentum > 0 ? "long" : "short";
  } else if (settings.strategy === "mean_reversion") {
    direction = momentum < 0 ? "long" : "short";
  } else {
    direction = momentum >= 0 ? "long" : "short";
  }

  if (settings.tradeSide === "long") return direction === "long" ? "long" : null;
  if (settings.tradeSide === "short") return direction === "short" ? "short" : null;
  return direction;
}

async function recordLiveClose(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  pair: string,
  symbol: string,
  position: bybit.BybitPosition,
  marketPrice: number,
  reason: string,
): Promise<LocalResponse> {
  const instrument = await bybit.getInstrument(httpRequest, symbol);
  const qty = bybit.roundQty(position.size, instrument.qtyStep);
  if (qty <= 0) {
    return { body: { ok: true, trade: null, marketPrice, reason: "no-position" } };
  }

  const direction = position.side ?? "long";
  await bybit.closePositionOrder(httpRequest, creds, {
    symbol,
    qty,
    side: direction,
    positionIdx: bybit.positionIdxFor(settings.positionMode, direction),
  });

  const closed = await fetchClosedWithRetry(creds, symbol);
  const pnl = closed?.pnl ?? position.unrealizedPnl ?? 0;
  const exitPrice = closed?.exit || marketPrice;
  const createdAt = closed?.createdAt ?? new Date().toISOString();

  settings.realizedPnl = money(settings.realizedPnl + pnl);
  settings.totalTrades += 1;
  settings.winningTrades += pnl > 0 ? 1 : 0;
  settings.lastTradeAt = createdAt;
  settings.openTrade = null;
  settings.updatedAt = createdAt;
  saveSettings(settings);
  pushTrade({
    side: direction === "long" ? "SELL" : "BUY",
    pair,
    price: exitPrice,
    quantity: qty,
    amount: money(qty * exitPrice),
    pnl: money(pnl),
    strategy: settings.strategy,
    createdAt,
  });

  return {
    body: {
      ok: true,
      trade: {
        side: direction === "long" ? "SELL" : "BUY",
        pair,
        price: exitPrice,
        quantity: qty,
        amount: money(qty * exitPrice),
        pnl: money(pnl),
        createdAt,
      },
      marketPrice: exitPrice,
      reason,
    },
  };
}

async function handleLiveTick(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  action: unknown,
): Promise<LocalResponse> {
  const pair = resolvePair(settings);
  const symbol = bybit.bybitSymbol(pair);

  const [ticker, position, instrument] = await Promise.all([
    bybit.getTicker(httpRequest, symbol),
    bybit.getPosition(httpRequest, creds, symbol),
    bybit.getInstrument(httpRequest, symbol),
  ]);
  const marketPrice = ticker.price;

  // Ручное закрытие позиции.
  if (action === "close") {
    if (position.size <= 0) {
      return { body: { ok: true, trade: null, marketPrice, reason: "no-position" } };
    }
    return recordLiveClose(settings, creds, pair, symbol, position, marketPrice, "manual-close");
  }

  if (settings.status !== "running") {
    return { body: { ok: true, trade: null, marketPrice, reason: "stopped" } };
  }

  // Позиция открыта: TP/SL стоят на бирже, ниже — локальная страховка.
  if (position.size > 0) {
    const entry = position.entry || settings.openTrade?.entry || 0;
    const direction = position.side ?? settings.openTrade?.direction ?? "long";
    const { takeProfit, stopLoss } = thresholdsFor(settings);
    const ratio =
      direction === "long"
        ? (marketPrice - entry) / entry
        : (entry - marketPrice) / entry;
    const targetHit = entry > 0 && ratio >= takeProfit;
    const stopHit = entry > 0 && ratio <= -stopLoss;
    if (targetHit || stopHit) {
      return recordLiveClose(
        settings,
        creds,
        pair,
        symbol,
        position,
        marketPrice,
        targetHit ? "risk-target" : "stop-loss",
      );
    }
    return { body: { ok: true, trade: null, marketPrice, reason: "holding" } };
  }

  // Позиции нет: решаем, входить ли.
  const cooldownMs = 20_000;
  if (
    settings.lastTradeAt &&
    Date.now() - new Date(settings.lastTradeAt).getTime() < cooldownMs
  ) {
    return { body: { ok: true, trade: null, marketPrice, reason: "cooldown" } };
  }

  const balance = await bybit.getBalance(httpRequest, creds);
  const orderAmount = Math.min(settings.budget, balance.equity);
  const qty = bybit.roundQty(orderAmount / marketPrice, instrument.qtyStep);
  if (qty < instrument.minOrderQty || qty <= 0) {
    return { body: { ok: true, trade: null, marketPrice, reason: "low-balance" } };
  }

  const direction = await entrySignal(settings, symbol);
  if (!direction) {
    return { body: { ok: true, trade: null, marketPrice, reason: "no-signal" } };
  }

  await bybit.trySetLeverage1x(httpRequest, creds, symbol);

  const { takeProfit, stopLoss } = thresholdsFor(settings);
  const tp =
    direction === "long"
      ? marketPrice * (1 + takeProfit)
      : marketPrice * (1 - takeProfit);
  const sl =
    direction === "long"
      ? marketPrice * (1 - stopLoss)
      : marketPrice * (1 + stopLoss);

  const createdAt = new Date().toISOString();
  await bybit.placeEntryOrder(httpRequest, creds, {
    symbol,
    direction,
    qty,
    takeProfit: bybit.roundPrice(tp, instrument.tickSize),
    stopLoss: bybit.roundPrice(sl, instrument.tickSize),
    positionIdx: bybit.positionIdxFor(settings.positionMode, direction),
  });

  settings.openTrade = {
    symbol,
    direction,
    qty,
    entry: marketPrice,
    openedAt: createdAt,
  };
  settings.lastTradeAt = createdAt;
  settings.updatedAt = createdAt;
  saveSettings(settings);
  pushTrade({
    side: direction === "long" ? "BUY" : "SELL",
    pair,
    price: marketPrice,
    quantity: qty,
    amount: money(qty * marketPrice),
    pnl: 0,
    strategy: settings.strategy,
    createdAt,
  });

  return {
    body: {
      ok: true,
      trade: {
        side: direction === "long" ? "BUY" : "SELL",
        pair,
        price: marketPrice,
        quantity: qty,
        amount: money(qty * marketPrice),
        pnl: 0,
        createdAt,
      },
      marketPrice,
      reason: "signal-entry",
    },
  };
}

/* ------------------------------------------------------------------ */
/* Перехват fetch                                                      */
/* ------------------------------------------------------------------ */

function parseBody(init: RequestInit | undefined): BotRequestBody {
  if (!init || typeof init.body !== "string") return {};
  try {
    const parsed: unknown = JSON.parse(init.body);
    return parsed && typeof parsed === "object" ? (parsed as BotRequestBody) : {};
  } catch {
    return {};
  }
}

async function routeLocal(
  pathname: string,
  searchParams: URLSearchParams,
  init: RequestInit | undefined,
): Promise<LocalResponse> {
  const method = (init?.method ?? "GET").toUpperCase();

  if (pathname === "/api/dashboard" && method === "GET") {
    return handleDashboard(searchParams);
  }
  if (pathname === "/api/bot" && method === "POST") {
    return handleBot(parseBody(init));
  }
  if (pathname === "/api/bot/tick" && method === "POST") {
    return handleTick(parseBody(init));
  }
  return errorBody("Неизвестный эндпоинт", 404);
}

function installLocalApi(): void {
  const originalFetch = window.fetch.bind(window);

  window.fetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;

    if (!url.startsWith("/api/")) {
      return originalFetch(input, init);
    }

    const parsed = new URL(url, window.location.origin);
    try {
      const { status = 200, body } = await routeLocal(
        parsed.pathname,
        parsed.searchParams,
        init,
      );
      return new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      });
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "Не удалось выполнить запрос";
      return new Response(JSON.stringify({ error: message }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    }
  };
}

installLocalApi();
