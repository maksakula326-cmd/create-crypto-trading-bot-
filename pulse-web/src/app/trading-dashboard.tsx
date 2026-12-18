"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { CSSProperties } from "react";
import type { ChartRange, MarketSnapshot } from "@/lib/market";

type TradeRecord = {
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

type Settings = {
  status: string;
  pair: string;
  strategy: string;
  riskProfile: string;
  budget: number;
  capital: number;
  availableBalance: number;
  positionQuantity: number;
  entryPrice: number;
  lastTradeAt: string | null;
  mode: string;
  tradeSide: string;
  watchlist: string[];
  hasApiKey: boolean;
  gridMode: string;
};

type PositionInfo = {
  side: string;
  quantity: number;
  entryPrice: number;
  unrealizedPnl: number;
};

type DashboardData = {
  settings: Settings;
  market: MarketSnapshot;
  markets: MarketSnapshot[];
  trades: TradeRecord[];
  positions: PositionInfo[];
  summary: {
    equity: number;
    realizedPnl: number;
    unrealizedPnl: number;
    totalPnl: number;
    totalTrades: number;
    winningTrades: number;
    winRate: number;
  };
};

type ConfigDraft = {
  pair: string;
  strategy: string;
  riskProfile: string;
  budget: number;
  mode?: string;
  tradeSide?: string;
  gridMode?: string;
  watchlist?: string[];
  watchlistText?: string;
  apiKey?: string;
  apiSecret?: string;
};
type Notice = { text: string; kind: "success" | "error" } | null;

type IconName =
  | "pulse"
  | "overview"
  | "robot"
  | "chart"
  | "history"
  | "sliders"
  | "help"
  | "bell"
  | "arrow-up"
  | "arrow-down"
  | "arrow-right"
  | "chevron"
  | "bolt"
  | "shield"
  | "wallet"
  | "clock"
  | "play"
  | "pause"
  | "close"
  | "check"
  | "refresh"
  | "trend"
  | "external"
  | "spark";

const pairs: string[] = ["XAU/USDT", "BTC/USDT", "ETH/USDT", "SOL/USDT", "BNB/USDT"];
const strategies = [
  { value: "momentum", label: "Импульсный трейдинг", detail: "Следует за движением рынка" },
  { value: "mean_reversion", label: "Возврат к среднему", detail: "Ищет коррекции цены" },
  { value: "breakout", label: "Пробой уровня", detail: "Ловит выход из диапазона" },
];
const riskProfiles = [
  { value: "conservative", label: "Низкий", detail: "0,8% цель · 0,6% стоп" },
  { value: "balanced", label: "Сбалансированный", detail: "1,4% цель · 1,0% стоп" },
  { value: "aggressive", label: "Высокий", detail: "2,4% цель · 1,6% стоп" },
];
const pairNames: Record<string, string> = {
  "XAU/USDT": "Gold",
  "BTC/USDT": "Bitcoin",
  "ETH/USDT": "Ethereum",
  "SOL/USDT": "Solana",
  "BNB/USDT": "BNB",
};
const pairSymbols: Record<string, string> = {
  "XAU/USDT": "Au",
  "BTC/USDT": "₿",
  "ETH/USDT": "◆",
  "SOL/USDT": "◎",
  "BNB/USDT": "◆",
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (name) {
    case "pulse":
      return <svg {...common}><path d="M3 12h4l3-7 4 14 3-7h4" /><circle cx="12" cy="12" r="10" opacity=".25" /></svg>;
    case "overview":
      return <svg {...common}><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="5" rx="2" /><rect x="13" y="10" width="8" height="11" rx="2" /><rect x="3" y="13" width="8" height="8" rx="2" /></svg>;
    case "robot":
      return <svg {...common}><rect x="4" y="7" width="16" height="13" rx="4" /><path d="M12 3v4M8 12h.01M16 12h.01M9 16h6" /><path d="M2 12h2m16 0h2" /></svg>;
    case "chart":
      return <svg {...common}><path d="M4 19V5m0 14h17" /><path d="m7 15 4-4 3 2 5-6" /><path d="M16 7h3v3" /></svg>;
    case "history":
      return <svg {...common}><path d="M3 12a9 9 0 1 0 2.7-6.4L3 8" /><path d="M3 3v5h5m4-1v5l3.5 2" /></svg>;
    case "sliders":
      return <svg {...common}><path d="M4 7h10m4 0h2M4 17h2m4 0h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>;
    case "help":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M9.6 9a2.5 2.5 0 1 1 4.5 1.5c-1.2 1.2-2.1 1.5-2.1 3M12 17h.01" /></svg>;
    case "bell":
      return <svg {...common}><path d="M18 9a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0" /></svg>;
    case "arrow-up":
      return <svg {...common}><path d="m7 14 5-5 5 5" /></svg>;
    case "arrow-down":
      return <svg {...common}><path d="m7 10 5 5 5-5" /></svg>;
    case "arrow-right":
      return <svg {...common}><path d="M5 12h14m-6-6 6 6-6 6" /></svg>;
    case "chevron":
      return <svg {...common}><path d="m7 10 5 5 5-5" /></svg>;
    case "bolt":
      return <svg {...common}><path d="m13 2-9 12h7l-1 8 10-13h-7l1-7Z" /></svg>;
    case "shield":
      return <svg {...common}><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z" /><path d="m9 12 2 2 4-4" /></svg>;
    case "wallet":
      return <svg {...common}><rect x="3" y="5" width="18" height="15" rx="3" /><path d="M3 9h18m-5 4h.01M7 5V3h11" /></svg>;
    case "clock":
      return <svg {...common}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "play":
      return <svg {...common}><path d="m8 5 12 7-12 7V5Z" fill="currentColor" stroke="none" /></svg>;
    case "pause":
      return <svg {...common}><path d="M8 5h3v14H8zM15 5h3v14h-3z" fill="currentColor" stroke="none" /></svg>;
    case "close":
      return <svg {...common}><path d="m18 6-12 12M6 6l12 12" /></svg>;
    case "check":
      return <svg {...common}><path d="m5 12 4 4L19 6" /></svg>;
    case "refresh":
      return <svg {...common}><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.6-2.6L20 9M4 15l2.8 2.6A7 7 0 0 0 18.4 15" /></svg>;
    case "trend":
      return <svg {...common}><path d="m3 17 6-6 4 4 8-9" /><path d="M15 6h6v6" /></svg>;
    case "external":
      return <svg {...common}><path d="M14 3h7v7m-1-6-9 9" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></svg>;
    case "spark":
      return <svg {...common}><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" /><path d="m19 15 .9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" /></svg>;
    default:
      return null;
  }
}

function formatMoney(value: number, digits = 2) {
  return `$${new Intl.NumberFormat("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number.isFinite(value) ? value : 0)}`;
}

function formatPrice(value: number) {
  const digits = value < 1 ? 5 : value < 100 ? 3 : 2;
  return formatMoney(value, digits);
}

function formatQuantity(value: number) {
  return new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 8 }).format(value);
}

function formatPercent(value: number) {
  return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatTradeTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Сейчас";
  return date.toLocaleString("ru-RU", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

function linePath(values: number[], width: number, height: number, padding = 3) {
  if (values.length < 2) return "";
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  return values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * width;
      const y = height - padding - ((value - min) / span) * (height - padding * 2);
      return `${index === 0 ? "M" : "L"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
}

function MiniSparkline({ positive, seed }: { positive: boolean; seed: number }) {
  const values = Array.from({ length: 16 }, (_, index) =>
    20 + index * (positive ? 0.42 : -0.28) + Math.sin(index * 1.7 + seed) * 3.6 + Math.cos(index * 0.67 + seed) * 1.3,
  );
  return (
    <svg className="mini-sparkline" viewBox="0 0 100 31" preserveAspectRatio="none" aria-hidden="true">
      <path d={linePath(values, 100, 28, 2)} fill="none" stroke={positive ? "#8bb85d" : "#d58d78"} strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function PriceChart({ prices, positive }: { prices: number[]; positive: boolean }) {
  const values = prices.length > 1 ? prices : Array.from({ length: 44 }, (_, index) => 100 + Math.sin(index * 0.48) * 1.2 + Math.cos(index * 0.19) * 0.9 + index * 0.025);
  const path = linePath(values, 760, 202, 10);
  const area = `${path} L760,202 L0,202 Z`;
  const lastValue = values[values.length - 1];
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  const lastY = 202 - 10 - ((lastValue - minimum) / (maximum - minimum || 1)) * 182;
  const tone = positive ? "#81b55c" : "#d27f69";

  return (
    <svg className="price-chart" viewBox="0 0 760 202" preserveAspectRatio="none" role="img" aria-label="График изменения цены">
      <defs>
        <linearGradient id="chart-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={tone} stopOpacity=".19" />
          <stop offset="100%" stopColor={tone} stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 1, 2, 3].map((line) => (
        <line key={line} x1="0" x2="760" y1={18 + line * 53} y2={18 + line * 53} stroke="#edf0eb" strokeDasharray="3 6" />
      ))}
      <path d={area} fill="url(#chart-area)" />
      <path d={path} fill="none" stroke={tone} strokeWidth="2.4" vectorEffect="non-scaling-stroke" />
      <circle cx="760" cy={lastY} r="4.5" fill={tone} stroke="white" strokeWidth="2" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function MetricTile({
  label,
  value,
  note,
  icon,
  tint = "green",
}: {
  label: string;
  value: string;
  note: string;
  icon: IconName;
  tint?: "green" | "orange" | "blue";
}) {
  return (
    <div className="metric-tile">
      <div className={`metric-icon ${tint}`}><Icon name={icon} size={17} /></div>
      <div className="metric-copy">
        <span>{label}</span>
        <strong>{value}</strong>
        <small>{note}</small>
      </div>
    </div>
  );
}

export default function TradingDashboard() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [config, setConfig] = useState<ConfigDraft | null>(null);
  const [range, setRange] = useState<ChartRange>("1D");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [activeNav, setActiveNav] = useState("overview");
  const [balanceHidden, setBalanceHidden] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const refresh = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await fetch(`/api/dashboard?range=${range}`, { cache: "no-store" });
      const payload = (await response.json()) as DashboardData & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Не удалось получить данные панели");
      setData(payload);
      setConfig((current) => current ?? {
        pair: payload.settings.pair,
        strategy: payload.settings.strategy,
        riskProfile: payload.settings.riskProfile,
        budget: payload.settings.budget,
        mode: payload.settings.mode,
        tradeSide: payload.settings.tradeSide,
        watchlist: payload.settings.watchlist,
        watchlistText: payload.settings.watchlist.join(", "),
        gridMode: payload.settings.gridMode,
      });
      setLastUpdated(new Date());
      setNotice((current) => (current?.kind === "error" ? null : current));
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Проверьте соединение и попробуйте ещё раз", kind: "error" });
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(true), 15_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  useEffect(() => {
    if (data?.settings.status !== "running") return;
    const timer = window.setInterval(async () => {
      try {
        await fetch("/api/bot/tick", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        await refresh(true);
      } catch {
        setNotice({ text: "Не удалось обновить симуляцию. Повторим автоматически.", kind: "error" });
      }
    }, 12_000);
    return () => window.clearInterval(timer);
  }, [data?.settings.status, refresh]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const strategy = strategies.find((item) => item.value === (config?.strategy ?? data?.settings.strategy)) ?? strategies[0];
  const risk = riskProfiles.find((item) => item.value === (config?.riskProfile ?? data?.settings.riskProfile)) ?? riskProfiles[1];
  const positionValue = data
    ? data.positions.reduce((sum, position) => sum + position.quantity * data.market.price, 0)
    : 0;
  const currentPair = config?.pair ?? data?.settings.pair ?? "BTC/USDT";
  const isRunning = data?.settings.status === "running";
  const isLive = (config?.mode ?? data?.settings.mode ?? "paper") === "live";

  /** Черновик настроек, собранный из текущих значений (для всех контролов панели). */
  function baseDraft(): ConfigDraft {
    const watchlist =
      config?.watchlistText !== undefined
        ? config.watchlistText.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean)
        : config?.watchlist ?? data?.settings.watchlist ?? pairs;
    return {
      pair: currentPair,
      strategy: config?.strategy ?? data?.settings.strategy ?? "momentum",
      riskProfile: config?.riskProfile ?? data?.settings.riskProfile ?? "balanced",
      budget: config?.budget ?? data?.settings.budget ?? 2500,
      mode: config?.mode ?? data?.settings.mode ?? "paper",
      tradeSide: config?.tradeSide ?? data?.settings.tradeSide ?? "long",
      gridMode: config?.gridMode ?? data?.settings.gridMode ?? "pyramid",
      watchlist,
      watchlistText: config?.watchlistText ?? watchlist.join(", "),
    };
  }

  const chartLabels = useMemo(() => {
    if (range === "1D") return ["00:00", "06:00", "12:00", "18:00", "Сейчас"];
    if (range === "1W") return ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
    return ["1", "7", "14", "21", "Сегодня"].map((day) => `${day} мая`);
  }, [range]);

  async function saveConfig(nextConfig?: ConfigDraft) {
    const draft = nextConfig ?? config;
    if (!draft) return;
    setBusy("save");
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        action: "configure",
        pair: draft.pair,
        strategy: draft.strategy,
        riskProfile: draft.riskProfile,
        budget: draft.budget,
        mode: draft.mode ?? data?.settings.mode ?? "paper",
        tradeSide: draft.tradeSide ?? data?.settings.tradeSide ?? "long",
        gridMode: draft.gridMode ?? data?.settings.gridMode ?? "pyramid",
        watchlist: (draft.watchlistText !== undefined
          ? draft.watchlistText.split(",").map((item) => item.trim().toUpperCase()).filter(Boolean)
          : draft.watchlist ?? data?.settings.watchlist ?? pairs),
      };
      if (draft.apiKey) payload.apiKey = draft.apiKey;
      if (draft.apiSecret) payload.apiSecret = draft.apiSecret;
      const response = await fetch("/api/bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Не удалось сохранить настройки");
      setConfig(draft);
      await refresh(true);
      setNotice({ text: "Настройки сохранены", kind: "success" });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Не удалось сохранить настройки", kind: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function selectPair(pair: string) {
    const next: ConfigDraft = { ...baseDraft(), pair };
    setConfig(next);
    await saveConfig(next);
  }

  async function toggleBot() {
    const action = isRunning ? "stop" : "start";
    setBusy(action);
    setNotice(null);
    try {
      const response = await fetch("/api/bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      const result = (await response.json()) as { error?: string };
      if (!response.ok) throw new Error(result.error || "Не удалось изменить состояние бота");

      if (action === "start") {
        const tickResponse = await fetch("/api/bot/tick", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{}",
        });
        if (!tickResponse.ok) throw new Error("Бот запущен, но первый цикл симуляции не прошёл");
      }
      await refresh(true);
      setNotice({
        text: action === "start" ? "Бот запущен — первая проверка рынка выполнена" : "Бот остановлен. Открытая позиция остаётся под вашим контролем.",
        kind: "success",
      });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Не удалось выполнить команду", kind: "error" });
    } finally {
      setBusy(null);
    }
  }

  async function closePosition() {
    setBusy("close");
    try {
      const response = await fetch("/api/bot/tick", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "close" }),
      });
      const result = (await response.json()) as { error?: string; trade?: { pnl: number } | null };
      if (!response.ok) throw new Error(result.error || "Не удалось закрыть позицию");
      await refresh(true);
      setNotice({
        text: result.trade ? `Позиция закрыта · результат ${formatMoney(result.trade.pnl)}` : "Открытой позиции нет",
        kind: "success",
      });
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Не удалось закрыть позицию", kind: "error" });
    } finally {
      setBusy(null);
    }
  }

  function jumpTo(id: string) {
    setActiveNav(id);
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  const navGroups = [
    {
      label: "РАБОЧЕЕ ПРОСТРАНСТВО",
      items: [
        { id: "overview", text: "Обзор", icon: "overview" as IconName },
        { id: "bot", text: "Торговый бот", icon: "robot" as IconName },
        { id: "market", text: "Рынок", icon: "chart" as IconName },
        { id: "history", text: "История сделок", icon: "history" as IconName },
      ],
    },
    {
      label: "НАСТРОЙКИ",
      items: [{ id: "strategy", text: "Стратегия и риск", icon: "sliders" as IconName }],
    },
  ];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand-lockup">
          <div className="brand-mark"><Icon name="pulse" size={22} /></div>
          <div className="brand-copy"><span>PULSE</span><small>TRADING STUDIO</small></div>
        </div>

        <div className="workspace-switcher">
          <div className="workspace-avatar">P</div>
          <div className="workspace-copy"><span>Моё пространство</span><small>Paper account</small></div>
          <Icon name="chevron" size={15} />
        </div>

        <nav className="sidebar-nav" aria-label="Основная навигация">
          {navGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <p className="nav-group-title">{group.label}</p>
              {group.items.map((item) => (
                <button
                  type="button"
                  className={`nav-item ${activeNav === item.id ? "active" : ""}`}
                  key={item.id}
                  onClick={() => jumpTo(item.id)}
                >
                  <Icon name={item.icon} size={18} />
                  <span>{item.text}</span>
                  {item.id === "bot" && isRunning && <i className="nav-live-dot" />}
                </button>
              ))}
            </div>
          ))}
        </nav>

        <div className="sidebar-spacer" />
        <div className="sidebar-help">
          <div className="help-symbol"><Icon name="help" size={18} /></div>
          <div><strong>Нужна помощь?</strong><span>Разберёмся вместе</span></div>
          <Icon name="arrow-right" size={15} />
        </div>
        <div className="sidebar-account">
          <div className="account-avatar">AT</div>
          <div className="account-copy"><strong>Алексей Трейдер</strong><span>Демо-аккаунт</span></div>
          <button className="account-more" type="button" aria-label="Меню профиля">···</button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="breadcrumb"><span>Рабочее пространство</span><b>/</b><strong>Обзор</strong></div>
          <div className="topbar-actions">
            <span className="exchange-status"><i />Рынок онлайн</span>
            <span className="topbar-divider" />
            <button type="button" className="top-icon-button" aria-label="Обновить данные" onClick={() => void refresh()}>
              <Icon name="refresh" size={17} />
            </button>
            <button type="button" className="top-icon-button notification-button" aria-label="Уведомления">
              <Icon name="bell" size={17} /><i />
            </button>
            <div className="top-avatar">AT</div>
          </div>
        </header>

        <main className="dashboard-content" id="overview">
          <div className="page-intro">
            <div>
              <div className="intro-kicker"><span className="kicker-line" /> ВАША ТОРГОВАЯ СРЕДА</div>
              <h1>Панель управления</h1>
              <p>Рынок меняется. Ваша стратегия работает.</p>
            </div>
            <div className="intro-right">
              {isLive ? (
                <div className="paper-label live"><span className="paper-dot" /> LIVE TRADING <span className="paper-label-separator">·</span> Реальные ордера Bybit</div>
              ) : (
                <div className="paper-label"><span className="paper-dot" /> PAPER TRADING <span className="paper-label-separator">·</span> Без реальных ордеров</div>
              )}
              <span className="last-sync">{lastUpdated ? `Обновлено ${lastUpdated.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}` : "Подключаемся к рынку…"}</span>
            </div>
          </div>

          {notice && (
            <div className={`toast-message ${notice.kind}`} role="status">
              <span className="toast-icon"><Icon name={notice.kind === "success" ? "check" : "help"} size={15} /></span>
              <span>{notice.text}</span>
              <button type="button" aria-label="Закрыть уведомление" onClick={() => setNotice(null)}><Icon name="close" size={15} /></button>
            </div>
          )}

          <section className="market-section" id="market">
            <div className="section-heading market-heading">
              <div><span className="section-kicker">РЫНОК СЕЙЧАС</span><h2>Избранные активы</h2></div>
              <span className="market-feed-label"><i />{data?.market.source === "binance" ? "Данные Binance" : data?.market.source === "bybit" ? "Данные Bybit" : "Демо-поток"} <span>·</span> обновление каждые 15 сек</span>
            </div>
            <div className="market-grid">
              {(data?.markets ?? pairs.map((pair) => ({ pair, price: 0, changePercent: 0, high24h: 0, low24h: 0, volume24h: 0, chartPrices: [], source: "fallback" as const }))).map((market, index) => {
                const pair = market.pair;
                const positive = market.changePercent >= 0;
                const active = currentPair === pair;
                return (
                  <button
                    key={pair}
                    type="button"
                    className={`market-card ${active ? "selected" : ""}`}
                    onClick={() => void selectPair(pair)}
                    aria-label={`Выбрать ${pair}`}
                  >
                    <div className="coin-icon"><span className={`coin-symbol coin-${pair.split("/")[0].toLowerCase()}`}>{pairSymbols[pair]}</span></div>
                    <div className="market-card-top"><span>{pair.split("/")[0]} <small>/ USDT</small></span><span className={`market-change ${positive ? "positive" : "negative"}`}><Icon name={positive ? "arrow-up" : "arrow-down"} size={13} />{formatPercent(market.changePercent)}</span></div>
                    <strong className="market-price">{market.price > 0 ? formatPrice(market.price) : "—"}</strong>
                    <div className="market-card-footer"><span>{pairNames[pair] ?? pair.split("/")[0]}</span><MiniSparkline positive={positive} seed={index + 2} /></div>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="primary-grid">
            <section className="panel portfolio-panel" aria-labelledby="portfolio-title">
              <div className="portfolio-topline">
                <div>
                  <div className="balance-label"><span className="balance-indicator" /> ОБЩАЯ СТОИМОСТЬ ПОРТФЕЛЯ
                    <button className="visibility-toggle" type="button" aria-label={balanceHidden ? "Показать баланс" : "Скрыть баланс"} onClick={() => setBalanceHidden(!balanceHidden)}>
                      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></svg>
                    </button>
                  </div>
                  <div className="portfolio-amount-row">
                    <h2 id="portfolio-title">{balanceHidden ? "••••••••" : data ? formatMoney(data.summary.equity) : loading ? "Подключаемся…" : "—"}</h2>
                    <span className={`pnl-chip ${!data || data.summary.totalPnl >= 0 ? "positive" : "negative"}`}>
                      <Icon name={data && data.summary.totalPnl < 0 ? "arrow-down" : "arrow-up"} size={13} />
                      {balanceHidden ? "•••" : data ? `${formatMoney(data.summary.totalPnl)} · ${formatPercent(data.summary.equity > 0 ? (data.summary.totalPnl / data.settings.capital) * 100 : 0)}` : "$0.00 · 0.00%"}
                    </span>
                  </div>
                  <p className="portfolio-caption">Общий баланс <span>•</span> стартовый капитал {formatMoney(data?.settings.capital ?? 10_000)}</p>
                </div>
                <div className="chart-current-price">
                  <span>{currentPair} <span className="chart-current-label">ТЕКУЩАЯ ЦЕНА</span></span>
                  <strong>{data ? formatPrice(data.market.price) : "—"}</strong>
                  <small className={data && data.market.changePercent < 0 ? "text-down" : "text-up"}>{data ? `${formatPercent(data.market.changePercent)} за 24 ч` : "Загружаем котировку"}</small>
                </div>
              </div>

              <div className="chart-wrap">
                <div className="chart-y-labels"><span>{data ? formatPrice(data.market.high24h) : "—"}</span><span>{data ? formatPrice((data.market.high24h + data.market.low24h) / 2) : "—"}</span><span>{data ? formatPrice(data.market.low24h) : "—"}</span></div>
                <PriceChart prices={data?.market.chartPrices ?? []} positive={data?.market.changePercent !== undefined ? data.market.changePercent >= 0 : true} />
              </div>
              <div className="chart-axis-labels">{chartLabels.map((label, index) => <span key={`${label}-${index}`}>{label}</span>)}</div>

              <div className="portfolio-footer">
                <div className="portfolio-stat"><span>Доступно</span><strong>{balanceHidden ? "••••••" : formatMoney(data?.settings.availableBalance ?? 0)}</strong></div>
                <div className="portfolio-stat"><span>В открытой позиции</span><strong>{balanceHidden ? "••••••" : formatMoney(positionValue)}</strong></div>
                <div className="portfolio-stat"><span>Реализованный P&amp;L</span><strong className={(data?.summary.realizedPnl ?? 0) >= 0 ? "text-up" : "text-down"}>{balanceHidden ? "••••••" : formatMoney(data?.summary.realizedPnl ?? 0)}</strong></div>
                <div className="chart-periods" role="group" aria-label="Период графика">
                  {(["1D", "1W", "1M"] as ChartRange[]).map((period) => <button key={period} type="button" className={range === period ? "active" : ""} onClick={() => setRange(period)}>{period}</button>)}
                </div>
              </div>
            </section>

            <section className="bot-panel" id="bot" aria-labelledby="bot-title">
              <div className="bot-panel-top">
                <div className="bot-title-wrap">
                  <div className="bot-mark"><Icon name="pulse" size={20} /></div>
                  <div><span className="bot-kicker">АВТОМАТИЗАЦИЯ</span><h2 id="bot-title">Торговый бот</h2></div>
                </div>
                <span className={`bot-state ${isRunning ? "running" : "stopped"}`}><i />{isRunning ? "Активен" : "На паузе"}</span>
              </div>
              <div className="bot-description">{isLive ? "Ваш алгоритм анализирует рынок и исполняет реальные ордера на Bybit. Тейк-профит и стоп-лосс ставятся на бирже." : "Ваш алгоритм анализирует рынок и исполняет сделки в безопасном режиме симуляции."}</div>

              <div className="bot-live-indicator">
                <div className={`bot-orbit ${isRunning ? "is-running" : ""}`}><span className="orbit-core"><Icon name="pulse" size={23} /></span><i className="orbit-satellite" /></div>
                <div className="bot-status-copy"><span>{isRunning ? "АЛГОРИТМ РАБОТАЕТ" : "ГОТОВ К ЗАПУСКУ"}</span><strong>{isRunning ? "Следим за рынком" : "Всё под контролем"}</strong><small>{isRunning ? "Следующий цикл через несколько секунд" : "Настройте правила и запустите бота"}</small></div>
              </div>

              <div className="bot-detail-grid">
                <div><span>АКТИВНАЯ СТРАТЕГИЯ</span><strong>{strategy.label}</strong></div>
                <div><span>УРОВЕНЬ РИСКА</span><strong>{risk.label}</strong></div>
                <div><span>ТОРГОВАЯ ПАРА</span><strong>{currentPair}</strong></div>
                <div><span>РАЗМЕР СДЕЛКИ</span><strong>{formatMoney(config?.budget ?? data?.settings.budget ?? 2500)}</strong></div>
              </div>

              <button type="button" className={`bot-toggle-button ${isRunning ? "is-running" : ""}`} disabled={busy === "start" || busy === "stop" || !data} onClick={() => void toggleBot()}>
                <Icon name={isRunning ? "pause" : "play"} size={17} />
                {busy === "start" || busy === "stop" ? "Секунду…" : isRunning ? "Приостановить бота" : "Запустить бота"}
                <Icon name="arrow-right" size={17} />
              </button>
              <div className="bot-disclaimer"><Icon name="shield" size={14} /><span>{isLive ? "Реальная торговля. Используйте API-ключ только для торговли, без права вывода средств." : "Только симуляция. Реальные средства не используются."}</span></div>

              {data && data.positions.map((position) => (
                <div className="open-position-card" key={position.side}>
                  <div className="position-copy"><span>ОТКРЫТАЯ ПОЗИЦИЯ · {position.side === "short" ? "ШОРТ" : "ЛОНГ"} · {data.settings.pair}</span><strong>{formatQuantity(position.quantity)} <small>{data.settings.pair.split("/")[0]}</small></strong></div>
                  <div className="position-value"><span>Нереализованный P&amp;L</span><strong className={position.unrealizedPnl >= 0 ? "text-up" : "text-down"}>{formatMoney(position.unrealizedPnl)}</strong></div>
                  <button type="button" className="close-position-button" disabled={busy === "close"} onClick={() => void closePosition()}>{busy === "close" ? "Закрываем…" : "Закрыть"}</button>
                </div>
              ))}
            </section>
          </div>

          <div className="secondary-grid">
            <section className="panel trades-panel" id="history" aria-labelledby="trades-title">
              <div className="section-heading trades-heading">
                <div><span className="section-kicker">ИСПОЛНЕНИЯ</span><h2 id="trades-title">Последние сделки</h2></div>
                <div className="trade-count"><span className="count-dot" />{data?.summary.totalTrades ?? 0} сделок</div>
              </div>
              <div className="trades-table-wrap">
                <table className="trades-table">
                  <thead><tr><th>СДЕЛКА</th><th>ЦЕНА</th><th>ОБЪЁМ</th><th>РЕЗУЛЬТАТ</th></tr></thead>
                  <tbody>
                    {data?.trades.map((trade) => (
                      <tr key={trade.id}>
                        <td><div className="trade-type-cell"><span className={`trade-side-icon ${trade.side === "BUY" ? "buy" : "sell"}`}><Icon name={trade.side === "BUY" ? "arrow-down" : "arrow-up"} size={13} /></span><div><strong className={trade.side === "BUY" ? "trade-buy" : "trade-sell"}>{trade.side === "BUY" ? "Покупка" : "Продажа"}</strong><small>{trade.pair} <span>·</span> {formatTradeTime(trade.createdAt)}</small></div></div></td>
                        <td className="numeric-cell">{formatPrice(trade.price)}</td>
                        <td className="numeric-cell">{formatMoney(trade.amount)}</td>
                        <td className={`numeric-cell pnl-cell ${trade.pnl > 0 ? "text-up" : trade.pnl < 0 ? "text-down" : "text-muted"}`}>{trade.side === "BUY" || trade.pnl === 0 ? "—" : `${trade.pnl > 0 ? "+" : ""}${formatMoney(trade.pnl)}`}</td>
                      </tr>
                    ))}
                    {!data?.trades.length && (
                      <tr><td colSpan={4} className="empty-trades"><span className="empty-trades-icon"><Icon name="history" size={22} /></span><strong>{loading ? "Загружаем журнал…" : "Пока нет сделок"}</strong><small>Запустите бота, чтобы увидеть первые исполнения здесь.</small></td></tr>
                    )}
                  </tbody>
                </table>
              </div>
              <div className="trades-footer"><span><Icon name="shield" size={14} /> {isLive ? "Сделки исполнены на Bybit" : "Все сделки проходят в режиме симуляции"}</span><span>Win rate <strong>{data?.summary.winRate.toFixed(0) ?? "0"}%</strong></span></div>
            </section>

            <section className="panel settings-panel" id="strategy" aria-labelledby="strategy-title">
              <div className="section-heading settings-heading">
                <div><span className="section-kicker">ПЕРСОНАЛИЗАЦИЯ</span><h2 id="strategy-title">Правила торговли</h2></div>
                <div className="settings-icon"><Icon name="sliders" size={17} /></div>
              </div>

              <label className="field-label" htmlFor="strategy-select">Стратегия</label>
              <div className="select-wrap"><select id="strategy-select" value={config?.strategy ?? data?.settings.strategy ?? "momentum"} onChange={(event) => setConfig({ ...baseDraft(), strategy: event.target.value })}>{strategies.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select><Icon name="chevron" size={15} /></div>
              <p className="field-hint">{strategy.detail}</p>

              <div className="risk-label-row"><label className="field-label" htmlFor="risk-select">Риск-профиль</label><span className="risk-badge"><Icon name="shield" size={12} /> {risk.label}</span></div>
              <div className="select-wrap"><select id="risk-select" value={config?.riskProfile ?? data?.settings.riskProfile ?? "balanced"} onChange={(event) => setConfig({ ...baseDraft(), riskProfile: event.target.value })}>{riskProfiles.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select><Icon name="chevron" size={15} /></div>
              <p className="field-hint">{risk.detail}</p>

              <div className="budget-heading"><label className="field-label" htmlFor="budget-range">Размер одной сделки</label><strong>{formatMoney(config?.budget ?? data?.settings.budget ?? 2500, 0)}</strong></div>
              <input
                id="budget-range"
                className="budget-range"
                type="range"
                min="100"
                max="5000"
                step="100"
                value={config?.budget ?? data?.settings.budget ?? 2500}
                style={{ "--range-progress": `${(((config?.budget ?? data?.settings.budget ?? 2500) - 100) / 4900) * 100}%` } as React.CSSProperties}
                onChange={(event) => setConfig({ ...baseDraft(), budget: Number(event.target.value) })}
              />
              <div className="budget-limits"><span>$100</span><span>$5 000</span></div>

              <hr className="settings-divider" />
              <div className="settings-subtitle"><Icon name="wallet" size={14} /> Биржа и API-ключи</div>

              <label className="field-label" htmlFor="mode-select">Режим торговли</label>
              <div className="select-wrap">
                <select
                  id="mode-select"
                  value={config?.mode ?? data?.settings.mode ?? "paper"}
                  onChange={(event) => setConfig({ ...baseDraft(), mode: event.target.value })}
                >
                  <option value="paper">Бумажная симуляция (без риска)</option>
                  <option value="live">Реальная торговля · Bybit</option>
                </select>
                <Icon name="chevron" size={15} />
              </div>

              {isLive && (
                <div className="live-warning">
                  <Icon name="bolt" size={14} />
                  <span>Бот будет открывать <strong>реальные ордера</strong> на вашем счёте Bybit. Создайте ключ API <strong>только для торговли</strong>, без права вывода средств.</span>
                </div>
              )}

              <label className="field-label" htmlFor="grid-select">Вход в рынок</label>
              <div className="select-wrap">
                <select
                  id="grid-select"
                  value={config?.gridMode ?? data?.settings.gridMode ?? "pyramid"}
                  onChange={(event) => setConfig({ ...baseDraft(), gridMode: event.target.value })}
                >
                  <option value="pyramid">Пирамида 5+5 · сетка уровней</option>
                  <option value="single">Одна сделка по сигналу</option>
                </select>
                <Icon name="chevron" size={15} />
              </div>
              <p className="field-hint">
                Пирамида: до 5 лимитных уровней в каждую сторону, общий TP/SL на позицию,
                после цели уровни выставляются заново. Шаг сетки зависит от профиля риска.
              </p>

              <label className="field-label" htmlFor="api-key-input">API-ключ Bybit</label>
              <input
                id="api-key-input"
                className="text-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={data?.settings.hasApiKey ? "Ключ сохранён — введите новый для замены" : "Вставьте API-ключ Bybit"}
                value={config?.apiKey ?? ""}
                onChange={(event) => setConfig({ ...baseDraft(), apiKey: event.target.value })}
              />

              <label className="field-label" htmlFor="api-secret-input">Секрет API</label>
              <input
                id="api-secret-input"
                className="text-input"
                type="password"
                autoComplete="off"
                spellCheck={false}
                placeholder={data?.settings.hasApiKey ? "Секрет сохранён — введите новый для замены" : "Вставьте секрет API"}
                value={config?.apiSecret ?? ""}
                onChange={(event) => setConfig({ ...baseDraft(), apiSecret: event.target.value })}
              />

              <label className="field-label" htmlFor="side-select">Направление сделок</label>
              <div className="select-wrap">
                <select
                  id="side-select"
                  value={config?.tradeSide ?? data?.settings.tradeSide ?? "long"}
                  onChange={(event) => setConfig({ ...baseDraft(), tradeSide: event.target.value })}
                >
                  <option value="long">Только вверх (лонг)</option>
                  <option value="short">Только вниз (шорт)</option>
                  <option value="both">Авто по сигналу · лонг или шорт</option>
                </select>
                <Icon name="chevron" size={15} />
              </div>

              <label className="field-label" htmlFor="watchlist-input">Пары для обзора</label>
              <input
                id="watchlist-input"
                className="text-input"
                type="text"
                autoComplete="off"
                spellCheck={false}
                placeholder="XAU/USDT, BTC/USDT, ETH/USDT, …"
                value={config?.watchlistText ?? (data?.settings.watchlist ?? pairs).join(", ")}
                onChange={(event) => setConfig({ ...baseDraft(), watchlistText: event.target.value })}
              />
              <p className="field-hint">До 12 пар через запятую (любые бессрочные контракты Bybit в USDT). Тапните карточку выше, чтобы выбрать торговую пару.</p>

              <div className="risk-note"><span className="risk-note-icon"><Icon name="bolt" size={14} /></span><span>Размер сделки не превысит доступный баланс. Стоп-лосс сработает автоматически.</span></div>
              <button type="button" className="save-settings-button" disabled={!data || busy === "save" || busy === "pair"} onClick={() => void saveConfig()}>
                {busy === "save" ? "Сохраняем…" : "Сохранить настройки"}<Icon name="arrow-right" size={16} />
              </button>
            </section>
          </div>

          <footer className="dashboard-footer">
            <div><span className="footer-pulse"><Icon name="pulse" size={15} /></span><span><strong>PULSE</strong> · Торгуйте с ясной головой.</span></div>
            <span><Icon name="shield" size={13} /> {isLive ? "Реальная торговля · Bybit · торгуйте на свой риск" : "Средства в безопасности · только paper trading"}</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
