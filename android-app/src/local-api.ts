/**
 * Автономный слой «API» для Android-приложения PULSE.
 *
 * Интерфейс (trading-dashboard.tsx) не изменён: он, как и в оригинальном
 * Next.js-проекте, обращается к /api/dashboard, /api/bot и /api/bot/tick.
 * Здесь эти маршруты реализованы прямо в браузере WebView:
 *   - рыночные данные берутся из Binance (src/lib/market.ts, общий модуль);
 *   - настройки и история сделок хранятся в localStorage устройства;
 *   - логика сделок повторяет src/app/api/bot/route.ts и .../tick/route.ts.
 */

import {
  SUPPORTED_PAIRS,
  getMarketBoard,
  getMarketSnapshot,
  type ChartRange,
  type TradingPair,
} from "@/lib/market";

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

function isSupportedPair(value: unknown): value is TradingPair {
  return typeof value === "string" && (SUPPORTED_PAIRS as readonly string[]).includes(value);
}

function errorBody(message: string, status: number): LocalResponse {
  return { status, body: { error: message } };
}

/** GET /api/dashboard?range=… — порт src/app/api/dashboard/route.ts */
async function handleDashboard(searchParams: URLSearchParams): Promise<LocalResponse> {
  const settings = loadSettings();
  const pair: TradingPair = isSupportedPair(settings.pair) ? settings.pair : "BTC/USDT";

  const requestedRange = searchParams.get("range") as ChartRange | null;
  const range =
    requestedRange && supportedRanges.includes(requestedRange) ? requestedRange : "1D";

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

/** POST /api/bot — порт src/app/api/bot/route.ts */
function handleBot(payload: BotRequestBody): LocalResponse {
  const action = payload.action;
  const settings = loadSettings();

  if (action === "start" || action === "stop") {
    settings.status = action === "start" ? "running" : "stopped";
    settings.updatedAt = new Date().toISOString();
    saveSettings(settings);
    return { body: { ok: true, status: settings.status } };
  }

  if (action !== "configure") {
    return errorBody("Неизвестная команда", 400);
  }

  if (payload.pair !== undefined) {
    if (typeof payload.pair !== "string" || !isSupportedPair(payload.pair)) {
      return errorBody("Выберите поддерживаемую торговую пару", 400);
    }
    if (settings.positionQuantity > 0 && payload.pair !== settings.pair) {
      return errorBody("Закройте открытую позицию перед сменой пары", 409);
    }
    settings.pair = payload.pair;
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

  settings.updatedAt = new Date().toISOString();
  saveSettings(settings);
  return { body: { ok: true } };
}

/** POST /api/bot/tick — порт src/app/api/bot/tick/route.ts */
async function handleTick(payload: BotRequestBody): Promise<LocalResponse> {
  const action = payload.action;
  const settings = loadSettings();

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
