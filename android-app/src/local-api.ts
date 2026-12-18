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
 *    только в localStorage устройства;
 *  - вход в live-режиме: «пирамида 5+5» (сетка лимитных уровней в каждую
 *    сторону, общий TP/SL на позицию, пополнение после достижения цели) или
 *    «одна сделка» (как в v1.1).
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

type SideTrades = { long: OpenTrade | null; short: OpenTrade | null };

type LadderAnchor = { price: number; at: string };

type AppliedStop = { entry: number; tp: number; sl: number };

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
  // Live-режим Bybit
  mode: "paper" | "live";
  tradeSide: "long" | "short" | "both";
  watchlist: string[];
  apiKey: string;
  apiSecret: string;
  positionMode: "one-way" | "hedge";
  liveActivated: boolean;
  gridMode: "pyramid" | "single";
  openTrades: SideTrades;
  ladderAnchor: LadderAnchor | null;
  appliedStops: Record<string, AppliedStop>;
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

type LivePosition = NonNullable<
  Awaited<ReturnType<typeof bybit.getPositions>>["long"]
>;

const SETTINGS_KEY = "pulse.bot.settings";
const TRADES_KEY = "pulse.bot.trades";
const MAX_STORED_TRADES = 500;
const DEFAULT_WATCHLIST = ["XAU/USDT", "BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT"];
const GRID_LEVELS = 5;
const COOLDOWN_MS = 20_000;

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
    gridMode: "pyramid",
    openTrades: { long: null, short: null },
    ladderAnchor: null,
    appliedStops: {},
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
  const stored = readStorage<
    (Partial<PersistedSettings> & { openTrade?: OpenTrade | null }) | null
  >(SETTINGS_KEY, null);
  const merged: PersistedSettings = { ...defaultSettings(), ...(stored ?? {}) };

  // Миграция с v1.1: одна позиция → записи по сторонам.
  if (!stored?.openTrades && stored?.openTrade) {
    const legacy = stored.openTrade;
    merged.openTrades =
      legacy.direction === "short"
        ? { long: null, short: legacy }
        : { long: legacy, short: null };
  }
  delete (merged as Partial<PersistedSettings> & { openTrade?: unknown }).openTrade;
  if (!merged.openTrades) merged.openTrades = { long: null, short: null };
  if (!merged.appliedStops) merged.appliedStops = {};
  return merged;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

/** Шаг сетки пирамиды (доля цены) — зависит от профиля риска. */
function gridStepFor(settings: PersistedSettings): number {
  if (settings.riskProfile === "conservative") return 0.005;
  if (settings.riskProfile === "aggressive") return 0.0025;
  return 0.0035;
}

function sidesFor(settings: PersistedSettings): Array<"long" | "short"> {
  if (settings.tradeSide === "long") return ["long"];
  if (settings.tradeSide === "short") return ["short"];
  return ["long", "short"];
}

function toPositionPayload(position: LivePosition) {
  return {
    side: position.side ?? "long",
    quantity: position.size,
    entryPrice: position.entry,
    unrealizedPnl: position.unrealizedPnl,
  };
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
        gridMode: settings.gridMode,
      },
      market,
      markets,
      trades: recentTrades,
      positions:
        quantity > 0
          ? [{ side: "long", quantity, entryPrice, unrealizedPnl }]
          : [],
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
/* Live: синхронизация позиций с биржей                                */
/* ------------------------------------------------------------------ */

async function fetchClosedMatch(
  creds: bybit.BybitCreds,
  symbol: string,
  side: "long" | "short",
  sinceMs: number,
): Promise<bybit.BybitClosedTrade | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const rows = await bybit
      .getClosedTrades(httpRequest, creds, symbol, 10)
      .catch(() => [] as bybit.BybitClosedTrade[]);
    const match = rows.find(
      (row) => row.side === side && row.createdTimeMs >= sinceMs - 120_000,
    );
    if (match) return match;
    if (attempt < 2) await sleep(600);
  }
  return null;
}

function recordSideClose(
  settings: PersistedSettings,
  pair: string,
  side: "long" | "short",
  openTrade: OpenTrade,
  closed: bybit.BybitClosedTrade | null,
): { pnl: number; exitPrice: number; qty: number; createdAt: string } {
  const pnl = closed?.pnl ?? 0;
  const exitPrice = closed?.exit || openTrade.entry;
  const qty = closed?.qty || openTrade.qty;
  const createdAt = closed?.createdAt ?? new Date().toISOString();

  settings.realizedPnl = money(settings.realizedPnl + pnl);
  settings.totalTrades += 1;
  settings.winningTrades += pnl > 0 ? 1 : 0;
  settings.lastTradeAt = createdAt;
  settings.openTrades[side] = null;
  delete settings.appliedStops[side];
  settings.updatedAt = createdAt;
  saveSettings(settings);
  pushTrade({
    side: side === "long" ? "SELL" : "BUY",
    pair,
    price: exitPrice,
    quantity: qty,
    amount: money(qty * exitPrice),
    pnl: money(pnl),
    strategy: settings.strategy,
    createdAt,
  });
  return { pnl, exitPrice, qty, createdAt };
}

/**
 * Сверка локальных записей с биржей: закрытия (TP/SL, ручные), новые
 * позиции (открыты вне приложения) и добавленные слои пирамиды.
 */
async function syncLivePositions(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  pair: string,
  symbol: string,
): Promise<{ long: LivePosition | null; short: LivePosition | null }> {
  const positions = await bybit.getPositions(httpRequest, creds, symbol);

  for (const side of ["long", "short"] as const) {
    const openTrade = settings.openTrades[side];
    const position = positions[side];

    if (openTrade && !position) {
      const closed = await fetchClosedMatch(creds, symbol, side, Date.parse(openTrade.openedAt));
      recordSideClose(settings, pair, side, openTrade, closed);
    } else if (!openTrade && position) {
      settings.openTrades[side] = {
        symbol,
        direction: side,
        qty: position.size,
        entry: position.entry,
        openedAt: new Date().toISOString(),
      };
      settings.updatedAt = new Date().toISOString();
      saveSettings(settings);
    } else if (openTrade && position) {
      // Слой пирамиды дозаполнился — обновляем локальную запись.
      if (
        Math.abs(openTrade.qty - position.size) > 1e-12 ||
        Math.abs(openTrade.entry - position.entry) > 1e-12
      ) {
        openTrade.qty = position.size;
        openTrade.entry = position.entry;
        settings.updatedAt = new Date().toISOString();
        saveSettings(settings);
      }
    }
  }

  return positions;
}

async function handleLiveDashboard(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  searchParams: URLSearchParams,
): Promise<LocalResponse> {
  const pair = resolvePair(settings);
  const range = resolveRange(searchParams);
  const symbol = bybit.bybitSymbol(pair);

  const [positions, market, markets, balance] = await Promise.all([
    syncLivePositions(settings, creds, pair, symbol),
    bybit.getSnapshot(httpRequest, pair, range),
    bybit.getBoard(httpRequest, settings.watchlist),
    bybit.getBalance(httpRequest, creds),
  ]);

  const recentTrades = loadTrades().slice(0, 12);
  const positionList = [positions.long, positions.short].filter(
    (item): item is LivePosition => item !== null,
  );
  const unrealizedPnl = positionList.reduce((sum, item) => sum + item.unrealizedPnl, 0);
  const equity = balance.equity;
  const first = positionList[0];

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
        positionQuantity: first?.size ?? 0,
        entryPrice: first?.entry ?? 0,
        lastTradeAt: settings.lastTradeAt,
        mode: settings.mode,
        tradeSide: settings.tradeSide,
        watchlist: settings.watchlist,
        hasApiKey: Boolean(settings.apiKey),
        gridMode: settings.gridMode,
      },
      market,
      markets,
      trades: recentTrades,
      positions: positionList.map(toPositionPayload),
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
        if (settings.gridMode === "pyramid" && verified.positionMode !== "hedge") {
          await bybit.switchToHedgeMode(httpRequest, creds);
          settings.positionMode = await bybit.getPositionMode(httpRequest, creds);
          if (settings.positionMode !== "hedge") {
            return errorBody(
              "Не удалось включить режим хедж: закройте открытые позиции и ордера на других символах Bybit",
              400,
            );
          }
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : "проверка не пройдена";
        return errorBody(`Bybit: ${message}`, 400);
      }
    }
    // Пирамида: при остановке снимаем сетку с биржи (позиции остаются под TP/SL).
    if (action === "stop" && settings.mode === "live" && settings.gridMode === "pyramid") {
      const creds = credsOf(settings);
      if (creds) {
        const symbol = bybit.bybitSymbol(resolvePair(settings));
        await bybit.cancelAllPending(httpRequest, creds, symbol);
        settings.ladderAnchor = null;
        settings.appliedStops = {};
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
  let nextGridMode = settings.gridMode;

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

  if (payload.gridMode !== undefined) {
    if (payload.gridMode !== "pyramid" && payload.gridMode !== "single") {
      return errorBody("Неизвестный режим входа", 400);
    }
    nextGridMode = payload.gridMode;
    if (nextGridMode === "pyramid" && (nextMode === "live" || settings.mode === "live")) {
      // Пирамиде нужен режим хедж — пробуем включить сразу ради понятной ошибки.
      const creds = nextApiKey && nextApiSecret ? { apiKey: nextApiKey, apiSecret: nextApiSecret } : null;
      if (creds) {
        try {
          if (nextPositionMode !== "hedge") {
            await bybit.switchToHedgeMode(httpRequest, creds);
            nextPositionMode = await bybit.getPositionMode(httpRequest, creds);
          }
          if (nextPositionMode !== "hedge") {
            return errorBody(
              "Не удалось включить режим хедж: закройте позиции и ордера на других символах Bybit",
              400,
            );
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : "ошибка";
          return errorBody(`Bybit: ${message}`, 400);
        }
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
    const hasOpenPosition =
      settings.positionQuantity > 0 ||
      settings.openTrades.long !== null ||
      settings.openTrades.short !== null;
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
  settings.gridMode = nextGridMode;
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

  return handlePaperTick(settings, action);
}

/* ---------------------- Paper (оригинальная логика) ---------------- */

async function handlePaperTick(
  settings: PersistedSettings,
  action: unknown,
): Promise<LocalResponse> {
  const pair: TradingPair = isSupportedPair(settings.pair) ? settings.pair : "BTC/USDT";
  const market = await getMarketSnapshot(pair, "1D");
  const now = new Date();
  const quantity = settings.positionQuantity;
  const entryPrice = settings.entryPrice;
  const availableBalance = settings.availableBalance;
  const { takeProfit, stopLoss } = thresholdsFor(settings);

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

  if (
    settings.lastTradeAt &&
    now.getTime() - new Date(settings.lastTradeAt).getTime() < COOLDOWN_MS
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

/* --------------------------- Live: tick ---------------------------- */

async function handleLiveTick(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  action: unknown,
): Promise<LocalResponse> {
  const pair = resolvePair(settings);
  const symbol = bybit.bybitSymbol(pair);

  // Ручное закрытие: снимаем сетку и закрываем все позиции.
  if (action === "close") {
    return closeAllLive(settings, creds, pair, symbol);
  }

  const positions = await syncLivePositions(settings, creds, pair, symbol);

  if (settings.status !== "running") {
    return {
      body: { ok: true, trade: null, marketPrice: 0, reason: "stopped" },
    };
  }

  if (settings.gridMode === "pyramid") {
    return pyramidTick(settings, creds, pair, symbol, positions);
  }
  return singleTick(settings, creds, pair, symbol, positions);
}

async function closeAllLive(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  pair: string,
  symbol: string,
): Promise<LocalResponse> {
  const since = Date.now() - 5000;
  await bybit.cancelAllPending(httpRequest, creds, symbol);

  const positions = await bybit.getPositions(httpRequest, creds, symbol);
  const instrument = await bybit.getInstrument(httpRequest, symbol);

  // Сначала «усыновляем» позиции без локальной записи, чтобы закрытие попало в статистику.
  for (const side of ["long", "short"] as const) {
    const position = positions[side];
    if (position && !settings.openTrades[side]) {
      settings.openTrades[side] = {
        symbol,
        direction: side,
        qty: position.size,
        entry: position.entry,
        openedAt: new Date(since).toISOString(),
      };
    }
  }
  saveSettings(settings);

  let anyClosed = false;
  for (const side of ["long", "short"] as const) {
    const position = positions[side];
    if (!position) continue;
    const qty = bybit.roundQty(position.size, instrument.qtyStep);
    if (qty <= 0) continue;
    await bybit.closePositionOrder(httpRequest, creds, {
      symbol,
      qty,
      side,
      positionIdx: bybit.positionIdxFor(settings.positionMode, side),
    });
    anyClosed = true;
  }

  // Записываем закрытия (TP/SL-строки биржи).
  await syncLivePositions(settings, creds, pair, symbol);

  const rows = await bybit
    .getClosedTrades(httpRequest, creds, symbol, 10)
    .catch(() => [] as bybit.BybitClosedTrade[]);
  const recent = rows.filter((row) => row.createdTimeMs >= since);
  const totalPnl = recent.reduce((sum, row) => sum + row.pnl, 0);

  settings.ladderAnchor = null;
  settings.appliedStops = {};
  settings.updatedAt = new Date().toISOString();
  saveSettings(settings);

  if (!anyClosed && recent.length === 0) {
    return { body: { ok: true, trade: null, marketPrice: 0, reason: "no-position" } };
  }

  const createdAt = new Date().toISOString();
  return {
    body: {
      ok: true,
      trade: {
        side: "SELL",
        pair,
        price: recent[0]?.exit ?? 0,
        quantity: recent[0]?.qty ?? 0,
        amount: 0,
        pnl: money(totalPnl),
        createdAt,
      },
      marketPrice: recent[0]?.exit ?? 0,
      reason: "manual-close",
    },
  };
}

/**
 * Пирамида 5+5: лимитная сетка в каждую сторону вокруг якорной цены,
 * общий TP/SL на позицию (уровень биржи), пополнение после исполнений и целей.
 */
async function pyramidTick(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  pair: string,
  symbol: string,
  positions: { long: LivePosition | null; short: LivePosition | null },
): Promise<LocalResponse> {
  if (settings.positionMode !== "hedge") {
    return errorBody(
      "Пирамида требует режим хедж: закройте позиции на других символах и перезапустите бота",
      500,
    );
  }

  const [ticker, instrument, balance] = await Promise.all([
    bybit.getTicker(httpRequest, symbol),
    bybit.getInstrument(httpRequest, symbol),
    bybit.getBalance(httpRequest, creds),
  ]);
  const price = ticker.price;
  const marketPrice = price;

  // 1. TP/SL на существующих позициях (по средней цене входа).
  const { takeProfit, stopLoss } = thresholdsFor(settings);
  for (const side of ["long", "short"] as const) {
    const position = positions[side];
    if (!position || position.entry <= 0) continue;
    const tp = bybit.roundPrice(
      side === "long"
        ? position.entry * (1 + takeProfit)
        : position.entry * (1 - takeProfit),
      instrument.tickSize,
    );
    const sl = bybit.roundPrice(
      side === "long"
        ? position.entry * (1 - stopLoss)
        : position.entry * (1 + stopLoss),
      instrument.tickSize,
    );
    const applied = settings.appliedStops[side];
    const unchanged =
      applied &&
      Math.abs(applied.entry - position.entry) <= instrument.tickSize &&
      Math.abs(applied.tp - tp) <= instrument.tickSize &&
      Math.abs(applied.sl - sl) <= instrument.tickSize;
    if (unchanged) continue;
    await bybit.setPositionTradingStop(httpRequest, creds, {
      symbol,
      side,
      takeProfit: tp,
      stopLoss: sl,
      positionIdx: bybit.positionIdxFor(settings.positionMode, side),
    });
    settings.appliedStops[side] = { entry: position.entry, tp, sl };
    settings.updatedAt = new Date().toISOString();
    saveSettings(settings);
  }

  // 2. Якорь сетки: сброс при сильном уходе цены.
  const step = gridStepFor(settings);
  const now = Date.now();
  let anchor = settings.ladderAnchor;
  if (
    anchor &&
    Math.abs(price / anchor.price - 1) > 4 * step &&
    now - Date.parse(anchor.at) > COOLDOWN_MS
  ) {
    await bybit.cancelAllPending(httpRequest, creds, symbol);
    anchor = null;
    settings.ladderAnchor = null;
    settings.appliedStops = {};
    saveSettings(settings);
  }
  if (!anchor) {
    if (
      settings.lastTradeAt &&
      now - new Date(settings.lastTradeAt).getTime() < COOLDOWN_MS
    ) {
      return { body: { ok: true, trade: null, marketPrice, reason: "cooldown" } };
    }
    anchor = { price, at: new Date(now).toISOString() };
    settings.ladderAnchor = anchor;
    settings.lastTradeAt = anchor.at;
    settings.updatedAt = anchor.at;
    saveSettings(settings);
  }

  // 3. Сколько уровней и какого объёма можем позволить.
  const minNotional = instrument.minOrderQty * price;
  const sideBudget = Math.min(settings.budget, balance.equity / 2);
  if (minNotional <= 0 || sideBudget < minNotional) {
    return { body: { ok: true, trade: null, marketPrice, reason: "low-balance" } };
  }
  const levels = Math.max(1, Math.min(GRID_LEVELS, Math.floor(sideBudget / minNotional)));
  const layerQty = Math.max(
    bybit.roundQty(sideBudget / levels / price, instrument.qtyStep),
    instrument.minOrderQty,
  );

  // 4. Размещаем недостающие слои.
  const pending = await bybit.getPendingLimits(httpRequest, creds, symbol);
  const sides = sidesFor(settings);
  let placed = 0;

  for (const side of sides) {
    const sidePending = pending.filter((order) => order.side === side);
    const position = positions[side];
    let usedNotional =
      (position?.size ?? 0) * price +
      sidePending.reduce((sum, order) => sum + order.qty * order.price, 0);

    for (let level = 1; level <= levels; level += 1) {
      const levelPrice = bybit.roundPrice(
        side === "long"
          ? anchor.price * (1 - step * level)
          : anchor.price * (1 + step * level),
        instrument.tickSize,
      );
      const alreadyPlaced = sidePending.some(
        (order) => Math.abs(order.price - levelPrice) <= instrument.tickSize,
      );
      if (alreadyPlaced) continue;
      const nextNotional = usedNotional + layerQty * price;
      if (nextNotional > sideBudget * 1.1) break; // бюджет стороны исчерпан
      await bybit.placeLimitOrder(httpRequest, creds, {
        symbol,
        direction: side,
        price: levelPrice,
        qty: layerQty,
        positionIdx: bybit.positionIdxFor(settings.positionMode, side),
      });
      usedNotional += layerQty * price;
      placed += 1;
    }
  }

  const openCount = (positions.long ? 1 : 0) + (positions.short ? 1 : 0);
  return {
    body: {
      ok: true,
      trade: null,
      marketPrice,
      reason: placed > 0 ? "grid-placed" : openCount > 0 ? "grid-holding" : "grid-idle",
    },
  };
}

/** v1.1: одна сделка по сигналу (рынок) с TP/SL на ордере. */
async function singleTick(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  pair: string,
  symbol: string,
  positions: { long: LivePosition | null; short: LivePosition | null },
): Promise<LocalResponse> {
  const [ticker, instrument] = await Promise.all([
    bybit.getTicker(httpRequest, symbol),
    bybit.getInstrument(httpRequest, symbol),
  ]);
  const marketPrice = ticker.price;
  const position = positions.long ?? positions.short;

  // Позиция открыта: TP/SL стоят на бирже, ниже — локальная страховка.
  if (position) {
    const side = position.side ?? "long";
    const entry = position.entry || settings.openTrades[side]?.entry || 0;
    const { takeProfit, stopLoss } = thresholdsFor(settings);
    const ratio =
      side === "long" ? (marketPrice - entry) / entry : (entry - marketPrice) / entry;
    const targetHit = entry > 0 && ratio >= takeProfit;
    const stopHit = entry > 0 && ratio <= -stopLoss;
    if (targetHit || stopHit) {
      return recordSingleClose(settings, creds, pair, symbol, position, marketPrice, targetHit ? "risk-target" : "stop-loss");
    }
    return { body: { ok: true, trade: null, marketPrice, reason: "holding" } };
  }

  if (
    settings.lastTradeAt &&
    Date.now() - new Date(settings.lastTradeAt).getTime() < COOLDOWN_MS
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
    direction === "long" ? marketPrice * (1 + takeProfit) : marketPrice * (1 - takeProfit);
  const sl =
    direction === "long" ? marketPrice * (1 - stopLoss) : marketPrice * (1 + stopLoss);

  const createdAt = new Date().toISOString();
  await bybit.placeEntryOrder(httpRequest, creds, {
    symbol,
    direction,
    qty,
    takeProfit: bybit.roundPrice(tp, instrument.tickSize),
    stopLoss: bybit.roundPrice(sl, instrument.tickSize),
    positionIdx: bybit.positionIdxFor(settings.positionMode, direction),
  });

  settings.openTrades[direction] = {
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

async function recordSingleClose(
  settings: PersistedSettings,
  creds: bybit.BybitCreds,
  pair: string,
  symbol: string,
  position: LivePosition,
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

  const openTrade = settings.openTrades[direction];
  const since = openTrade ? Date.parse(openTrade.openedAt) : Date.now() - 600_000;
  const closed = await fetchClosedMatch(creds, symbol, direction, since);
  const pnl = closed?.pnl ?? position.unrealizedPnl ?? 0;
  const exitPrice = closed?.exit || marketPrice;
  const createdAt = closed?.createdAt ?? new Date().toISOString();

  settings.realizedPnl = money(settings.realizedPnl + pnl);
  settings.totalTrades += 1;
  settings.winningTrades += pnl > 0 ? 1 : 0;
  settings.lastTradeAt = createdAt;
  settings.openTrades[direction] = null;
  delete settings.appliedStops[direction];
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

/**
 * Фильтр входа (режим «одна сделка»): по последним свечам определяем
 * направление и решаем, стоит ли открывать сделку.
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
