"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  AGENTS,
  SESSION,
  ambientLogLine,
  applyLiveMetrics,
  consensusOf,
  createInitialAccount,
  createInitialLog,
  createInitialTokens,
  createLiveTokens,
  evaluateToken,
  fmtCompact,
  fmtPrice,
  fmtUsd,
  stepTokens,
  type LiveMetrics,
  type LogLine,
  type MemeToken,
  type PaperAccount,
  type Position,
  type TradeMarker,
} from "@/lib/astra-engine";
import { fetchLivePairs } from "@/lib/dexscreener";

/* ------------------------------------------------------------------ logo */

function KnotLogo({ size = 34 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none" aria-hidden="true">
      <g stroke="currentColor" strokeWidth="6">
        <ellipse cx="50" cy="50" rx="40" ry="23" />
        <ellipse cx="50" cy="50" rx="40" ry="23" transform="rotate(60 50 50)" />
        <ellipse cx="50" cy="50" rx="40" ry="23" transform="rotate(120 50 50)" />
      </g>
    </svg>
  );
}

function PlayIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M7 4.5v15l13-7.5-13-7.5Z" fill="currentColor" />
    </svg>
  );
}

function PauseIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="6" y="4" width="4.4" height="16" rx="1" />
      <rect x="13.6" y="4" width="4.4" height="16" rx="1" />
    </svg>
  );
}

function ResetIcon() {
  return (
    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <path d="M20 12a8 8 0 1 1-2.3-5.6M20 3v4h-4" />
    </svg>
  );
}

/* ----------------------------------------------------------------- chart */

function CandleChart({
  token,
  markers,
  nowMs,
}: {
  token: MemeToken;
  markers: TradeMarker[];
  nowMs: number;
}) {
  const W = 860;
  const H = 360;
  const padR = 74;
  const padT = 14;
  const chartH = H - 64; // room for volume + time axis
  const volH = 44;

  const all = token.candles;
  const windowSize = 72;
  const offset = Math.max(0, all.length - windowSize);
  const candles = all.slice(offset);

  const ma = candles.map((_, i) => {
    const slice = candles.slice(Math.max(0, i - 19), i + 1);
    return slice.reduce((s, c) => s + c.close, 0) / slice.length;
  });

  let min = Infinity;
  let max = -Infinity;
  let volMax = 0;
  for (const c of candles) {
    min = Math.min(min, c.low);
    max = Math.max(max, c.high);
    volMax = Math.max(volMax, c.volume);
  }
  const span = max - min || 1;
  min -= span * 0.08;
  max += span * 0.08;

  const x = (i: number) => (i + 0.5) * ((W - padR) / candles.length);
  const y = (v: number) => padT + (1 - (v - min) / (max - min)) * chartH;
  const step = (W - padR) / candles.length;
  const bodyW = Math.max(2, step * 0.62);

  const last = candles[candles.length - 1];
  const up = last.close >= last.open;
  const lastColor = up ? "#2fe6a8" : "#ff5470";

  const maPoints = ma.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const axisValues = [0, 1, 2, 3].map((i) => min + ((max - min) * i) / 3).reverse();
  const fmtTime = (globalIndex: number) => {
    const d = new Date(nowMs - (all.length - 1 - globalIndex) * 60_000);
    return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  };

  return (
    <svg className="candle-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Candlestick chart for ${token.name}`}>
      {axisValues.map((v, i) => (
        <g key={i}>
          <line x1="0" x2={W - padR} y1={y(v)} y2={y(v)} className="chart-grid" />
          <text x={W - padR + 8} y={y(v) + 3} className="chart-axis">
            {fmtPrice(v)}
          </text>
        </g>
      ))}

      {candles.map((c, i) => {
        const isUp = c.close >= c.open;
        const color = isUp ? "#2fe6a8" : "#ff4d7a";
        const volBarH = Math.max(2, (c.volume / volMax) * volH);
        return (
          <g key={i}>
            <line x1={x(i)} x2={x(i)} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth="1.1" />
            <rect
              x={x(i) - bodyW / 2}
              y={y(Math.max(c.open, c.close))}
              width={bodyW}
              height={Math.max(1.2, Math.abs(y(c.open) - y(c.close)))}
              fill={color}
              opacity="0.92"
            />
            <rect
              x={x(i) - bodyW / 2}
              y={padT + chartH + volH - volBarH}
              width={bodyW}
              height={volBarH}
              fill={color}
              opacity="0.45"
            />
          </g>
        );
      })}

      <polyline points={maPoints} fill="none" stroke="#b9a5ff" strokeWidth="1.6" opacity="0.85" />

      <line x1="0" x2={W - padR} y1={y(last.close)} y2={y(last.close)} stroke={lastColor} strokeWidth="1" strokeDasharray="4 4" opacity="0.7" />
      <g>
        <rect x={W - padR + 4} y={y(last.close) - 10} width="66" height="20" rx="4" fill={lastColor} />
        <text x={W - padR + 37} y={y(last.close) + 4} textAnchor="middle" className="chart-last">
          {fmtPrice(last.close)}
        </text>
      </g>

      {markers
        .filter((m) => m.tokenId === token.id)
        .map((m, i) => {
          const local = m.candleIndex - offset;
          if (local < 0 || local >= candles.length) return null;
          const c = candles[local];
          const isBuy = m.side === "BUY";
          const label = isBuy ? "Buy" : m.pnlPct !== undefined ? `${m.pnlPct >= 0 ? "+" : "−"}${Math.abs(m.pnlPct).toFixed(1)}%` : "Sell";
          const ty = isBuy ? y(c.low) + 14 : y(c.high) - 26;
          const color = isBuy ? "#3b82f6" : "#ff4d7a";
          return (
            <g key={`${m.candleIndex}-${i}`}>
              <rect x={x(local) - 21} y={ty} width="42" height="15" rx="3" fill={color} />
              <text x={x(local)} y={ty + 11} textAnchor="middle" className="chart-marker">
                {label}
              </text>
            </g>
          );
        })}

      {[0, 0.33, 0.66, 1].map((p, i) => {
        const idx = Math.min(candles.length - 1, Math.round(p * (candles.length - 1)));
        return (
          <text key={i} x={x(idx)} y={H - 6} textAnchor="middle" className="chart-axis">
            {fmtTime(offset + idx)}
          </text>
        );
      })}
    </svg>
  );
}

/* ------------------------------------------------- persistence (localStorage) */

const SNAPSHOT_KEY = "astra-desk-v1";
const WATCHLIST_KEY = "astra-watchlist-v1";

type PersistedPosition = Position & { lastPrice?: number };

interface DeskSnapshot {
  version: 1;
  savedAt: number;
  mode: "sim" | "live";
  tick: number;
  account: { cash: number; startCapital: number; trades: number; wins: number; bestTrade: number };
  positions: PersistedPosition[];
  log: LogLine[];
  markers: TradeMarker[];
  focusId: string | null;
  pairsScanned: number;
  passed: number;
  blocked: number;
}

function loadSnapshot(): DeskSnapshot | null {
  try {
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as DeskSnapshot;
    if (parsed.version !== 1 || !parsed.account || typeof parsed.account.cash !== "number") return null;
    return parsed;
  } catch {
    return null;
  }
}

function loadWatchlist(): string[] {
  try {
    const raw = localStorage.getItem(WATCHLIST_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((m): m is string => typeof m === "string") : [];
  } catch {
    return [];
  }
}

function saveWatchlist(mints: string[]) {
  try {
    localStorage.setItem(WATCHLIST_KEY, JSON.stringify(mints));
  } catch {
    // storage unavailable (private mode etc.) — watchlist just won't persist
  }
}

/* ------------------------------------------------------------- dashboard */

const SPEEDS = [1, 2, 4] as const;

export default function AstraDashboard() {
  const [tokens, setTokens] = useState<MemeToken[]>(createInitialTokens);
  const [account, setAccount] = useState<PaperAccount>(() => createInitialAccount(createInitialTokens()));
  const [positions, setPositions] = useState<Position[]>(() => account.positions);
  const [log, setLog] = useState<LogLine[]>(createInitialLog);
  const [markers, setMarkers] = useState<TradeMarker[]>([
    { tokenId: "chompy", side: "BUY", candleIndex: 72 },
    { tokenId: "chompy", side: "BUY", candleIndex: 88 },
  ]);
  const [focusId, setFocusId] = useState("dizzle");
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(1);
  const [tick, setTick] = useState(0);
  const [rotation, setRotation] = useState(0);
  const [pairsScanned, setPairsScanned] = useState(181);
  const [signalsPerSec, setSignalsPerSec] = useState(66);
  const [passed, setPassed] = useState(8);
  const [blocked, setBlocked] = useState(6);
  const [now, setNow] = useState(() => new Date());
  const [mode, setMode] = useState<"sim" | "live">("sim");
  const [lastPoll, setLastPoll] = useState<Date | null>(null);
  const [watchlist, setWatchlist] = useState<string[]>([]);
  const [wlInput, setWlInput] = useState("");
  const [wlError, setWlError] = useState("");

  const logIdRef = useRef(100);
  const modeRef = useRef<"sim" | "live">("sim");
  const userToggledRef = useRef(false);
  const livePairsRef = useRef<LiveMetrics[]>([]);
  const watchlistRef = useRef<string[]>([]);
  const savedRef = useRef<DeskSnapshot | null>(null);
  const mergeConsumedRef = useRef(false);
  const stateRef = useRef<{
    account: PaperAccount;
    positions: Position[];
    log: LogLine[];
    markers: TradeMarker[];
    mode: "sim" | "live";
    tick: number;
    pairsScanned: number;
    passed: number;
    blocked: number;
    focusId: string;
    tokens: MemeToken[];
  } | null>(null);

  useEffect(() => {
    stateRef.current = {
      account,
      positions,
      log,
      markers,
      mode,
      tick,
      pairsScanned,
      passed,
      blocked,
      focusId,
      tokens,
    };
  });
  const userFocusUntilRef = useRef(0);
  const lastBuyTickRef = useRef(-99);
  const prevVerdictRef = useRef<string>("BLOCK");
  const logBoxRef = useRef<HTMLDivElement>(null);

  /* clock */
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  /* fire-and-forget Telegram alert (server route is a no-op unless configured) */
  const alertTrade = (action: string, token: string, detail: string) => {
    fetch("/api/telegram-alert", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, token, detail }),
    }).catch(() => undefined);
  };

  /* ------------------------------------------------------ session persistence */

  const saveSnapshot = () => {
    const s = stateRef.current;
    if (!s) return;
    try {
      const snap: DeskSnapshot = {
        version: 1,
        savedAt: Date.now(),
        mode: s.mode,
        tick: s.tick,
        account: {
          cash: s.account.cash,
          startCapital: s.account.startCapital,
          trades: s.account.trades,
          wins: s.account.wins,
          bestTrade: s.account.bestTrade,
        },
        positions: s.positions.map((p) => ({
          ...p,
          lastPrice: s.tokens.find((t) => t.id === p.tokenId)?.price ?? p.entryPrice,
        })),
        log: s.log.slice(-100),
        markers: s.markers.slice(-60),
        focusId: s.focusId,
        pairsScanned: s.pairsScanned,
        passed: s.passed,
        blocked: s.blocked,
      };
      localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(snap));
    } catch {
      // storage unavailable — session simply won't persist
    }
  };

  useEffect(() => {
    const save = () => saveSnapshot();
    const id = setInterval(save, 3000);
    const onVis = () => {
      if (document.visibilityState === "hidden") save();
    };
    window.addEventListener("beforeunload", save);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      window.removeEventListener("beforeunload", save);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  /* restore saved session once, right after mount (avoids hydration mismatch).
     Reading an external store (localStorage) on mount and seeding state from
     it is the one legitimate use of setState-in-effect here. */
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const snap = loadSnapshot();
    savedRef.current = snap;
    const wl = loadWatchlist();
    if (wl.length) {
      setWatchlist(wl);
      watchlistRef.current = wl;
    }
    if (!snap) return;
    if (snap.log?.length) {
      setLog(snap.log);
      logIdRef.current = Math.max(100, ...snap.log.map((l) => l.id)) + 1;
    }
    if (snap.markers?.length) setMarkers(snap.markers);
    setTick(snap.tick ?? 0);
    setPairsScanned(snap.pairsScanned ?? 181);
    setPassed(snap.passed ?? 8);
    setBlocked(snap.blocked ?? 6);
    if (snap.mode === "sim") {
      setAccount({
        cash: snap.account.cash,
        startCapital: snap.account.startCapital,
        trades: snap.account.trades,
        wins: snap.account.wins,
        bestTrade: snap.account.bestTrade,
        positions: [],
      });
      setPositions(
        (snap.positions ?? []).map((p) => ({
          tokenId: p.tokenId,
          quantity: p.quantity,
          entryPrice: p.entryPrice,
          sizePct: p.sizePct,
          cost: p.cost,
          openedTick: p.openedTick,
        })),
      );
      if (snap.focusId) setFocusId(snap.focusId);
    }
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  /* autoscroll terminal */
  useEffect(() => {
    const el = logBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);

  const pushLog = (lines: LogLine[]) => {
    setLog((prev) => [...prev, ...lines].slice(-140));
  };

  const timeLabel = (d = new Date()) =>
    d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  const doTick = () => {
    const next = mode === "live" ? tokens : stepTokens(tokens);
    const t = tick + 1;
    setTick(t);
    setTokens(next);
    setRotation((r) => (r + 1.1) % 360);
    setPairsScanned((p) => p + Math.floor(Math.random() * 4));
    setSignalsPerSec((s) => Math.max(18, Math.min(96, Math.round(s * 0.7 + Math.random() * 40))));

    let focus = focusId;
    if (t > userFocusUntilRef.current && t % 10 === 0) {
      const idx = next.findIndex((tk) => tk.id === focusId);
      focus = next[(idx + 1) % next.length].id;
      setFocusId(focus);
    }
    const focused = next.find((tk) => tk.id === focus) ?? next[0];
    const verdict = evaluateToken(focused);
    const newLines: LogLine[] = [];
    const newMarkers: TradeMarker[] = [];
    const stamp = () => timeLabel();
    const makeLine = (action: LogLine["action"], token: string, detail: string): LogLine => ({
      id: ++logIdRef.current,
      time: stamp(),
      action,
      token,
      detail,
    });

    /* ---- account: exits first, then entry on a fresh BUY verdict ---- */
    let cash = account.cash;
    let { trades, wins, bestTrade } = account;
    const openPositions: Position[] = [];

    for (const pos of positions) {
      const token = next.find((tk) => tk.id === pos.tokenId);
      if (!token) continue;
      const pnlPct = ((token.price - pos.entryPrice) / pos.entryPrice) * 100;
      const pnlUsd = token.price * pos.quantity - pos.cost;
      const age = t - pos.openedTick;
      let reason: string | null = null;
      if (pnlPct >= 12) reason = "take profit +12%";
      else if (pnlPct <= -8) reason = "stop loss −8%";
      else if (token.momentum < -0.55 && consensusOf(token) < 0.5) reason = "momentum fading · out";
      else if (age >= 45) reason = "time stop";

      if (reason) {
        cash += token.price * pos.quantity;
        trades += 1;
        if (pnlUsd > 0) wins += 1;
        bestTrade = Math.max(bestTrade, pnlUsd);
        newMarkers.push({ tokenId: token.id, side: "SELL", candleIndex: token.candles.length - 1, pnlPct });
        newLines.push(
          makeLine("SELL", token.name, `${pnlUsd >= 0 ? "+" : "−"}$${Math.abs(pnlUsd).toFixed(2)} · ${reason}`),
        );
      } else {
        openPositions.push(pos);
      }
    }

    const equityBeforeEntry = cash + openPositions.reduce((sum, p) => {
      const tk = next.find((x) => x.id === p.tokenId);
      return sum + (tk ? tk.price * p.quantity : p.cost);
    }, 0);

    if (
      verdict.kind === "BUY" &&
      !openPositions.some((p) => p.tokenId === focused.id) &&
      cash >= 4 &&
      t - lastBuyTickRef.current >= 6 &&
      openPositions.length < 3
    ) {
      const cost = Math.min(cash * 0.5, equityBeforeEntry * 0.5);
      if (cost >= 3) {
        const position: Position = {
          tokenId: focused.id,
          quantity: cost / focused.price,
          entryPrice: focused.price,
          sizePct: Math.round((cost / Math.max(equityBeforeEntry, 1)) * 100),
          cost,
          openedTick: t,
        };
        openPositions.push(position);
        cash -= cost;
        lastBuyTickRef.current = t;
        newMarkers.push({ tokenId: focused.id, side: "BUY", candleIndex: focused.candles.length - 1 });
        newLines.push(makeLine("BUY", focused.name, `size ${position.sizePct}% · ${verdict.agreeCount} agents agree`));
        setPassed((p) => p + 1);
      }
    } else if (verdict.kind === "BUY") {
      setPassed((p) => p + 1);
    }

    if (verdict.kind === "BLOCK" && prevVerdictRef.current !== "BLOCK") {
      newLines.push(makeLine("BLOCK", focused.name, verdict.detail));
      setBlocked((b) => b + 1);
    }
    prevVerdictRef.current = verdict.kind;

    setAccount({ ...account, cash, trades, wins, bestTrade, positions: openPositions });
    setPositions(openPositions);

    /* ---- ambient chatter so the terminal always feels alive ---- */
    if (newLines.length === 0 && t % 4 === 0) {
      const token = next[Math.floor(Math.random() * next.length)];
      const ambient = ambientLogLine(token);
      newLines.push(makeLine(ambient.action, ambient.token, ambient.detail));
    }

    if (newMarkers.length) setMarkers((m) => [...m, ...newMarkers].slice(-60));
    if (newLines.length) {
      pushLog(newLines);
      for (const line of newLines) {
        if (line.action === "BUY" || line.action === "SELL") {
          alertTrade(line.action, line.token, line.detail);
        }
      }
    }
  };

  useEffect(() => {
    if (!running) return;
    const id = setInterval(doTick, 950 / speed);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, speed, tokens, account, positions, focusId, tick]);

  /* ---------------------------------------------------------- live mode */

  const startLiveSession = (pairs: LiveMetrics[], source: string, useMerge = false) => {
    const liveTokens = createLiveTokens(pairs);
    const merge = useMerge && !mergeConsumedRef.current ? savedRef.current : null;
    if (merge) mergeConsumedRef.current = true;

    let cash = 30;
    let trades = 0;
    let wins = 0;
    let bestTrade = 0;
    let keptPositions: Position[] = [];
    let mergedLog: LogLine[] | null = null;
    let mergedMarkers: TradeMarker[] = [];
    const closedLines: LogLine[] = [];

    if (merge?.mode === "live") {
      cash = merge.account.cash;
      trades = merge.account.trades;
      wins = merge.account.wins;
      bestTrade = merge.account.bestTrade;
      for (const p of merge.positions ?? []) {
        const stillOnWheel = liveTokens.some((t) => t.id === p.tokenId);
        if (stillOnWheel) {
          keptPositions.push({
            tokenId: p.tokenId,
            quantity: p.quantity,
            entryPrice: p.entryPrice,
            sizePct: p.sizePct,
            cost: p.cost,
            openedTick: p.openedTick,
          });
        } else {
          // Token left the wheel while the page was closed: settle at the
          // last price we honestly saw, and say so in the log.
          const exitPrice = p.lastPrice ?? p.entryPrice;
          const proceeds = p.quantity * exitPrice;
          if (proceeds > 0) {
            cash += proceeds;
            trades += 1;
            const pnl = proceeds - p.cost;
            if (pnl > 0) wins += 1;
            bestTrade = Math.max(bestTrade, pnl);
          }
          closedLines.push({
            id: ++logIdRef.current,
            time: timeLabel(),
            action: "SYS",
            token: `${p.tokenId.slice(0, 6)}…`,
            detail: `closed at last price ${fmtPrice(exitPrice)} (token left wheel)`,
          });
        }
      }
      mergedLog = merge.log ?? [];
      mergedMarkers = (merge.markers ?? []).filter((m) => liveTokens.some((t) => t.id === m.tokenId));
      setTick(merge.tick ?? 0);
      setPairsScanned(merge.pairsScanned ?? 320);
      setPassed(merge.passed ?? 0);
      setBlocked(merge.blocked ?? 0);
    } else {
      setTick(0);
      setPairsScanned(320);
      setPassed(0);
      setBlocked(0);
    }

    setTokens(liveTokens);
    setAccount({ cash, startCapital: 30, trades, wins, bestTrade, positions: keptPositions });
    setPositions(keptPositions);
    setMarkers(mergedMarkers);
    setFocusId(keptPositions[0]?.tokenId ?? liveTokens[0].id);
    setRotation(0);
    lastBuyTickRef.current = -99;
    prevVerdictRef.current = "";
    userFocusUntilRef.current = 0;

    const stamp = timeLabel();
    const filterNote = source === "trending" ? " · liq filter $50K+" : "";
    const sysLines: LogLine[] = [
      {
        id: ++logIdRef.current,
        time: stamp,
        action: "SYS",
        token: "DEX",
        detail: merge
          ? `LIVE resumed via DexScreener (${source}) · paper portfolio restored${filterNote}`
          : `LIVE prices via DexScreener (${source}) · paper execution $30${filterNote}`,
      },
      {
        id: ++logIdRef.current,
        time: stamp,
        action: "SYS",
        token: "RUG",
        detail: "rug score = liquidity/age heuristic, not a guarantee",
      },
      ...closedLines,
    ];
    setLog(mergedLog ? [...mergedLog, ...sysLines].slice(-140) : sysLines);
    setMode("live");
    modeRef.current = "live";
    setLastPoll(new Date());
  };

  const pollLive = async (adopt: boolean) => {
    try {
      const result = await fetchLivePairs(watchlistRef.current);
      livePairsRef.current = result.pairs;
      setLastPoll(new Date());
      if (adopt) {
        startLiveSession(result.pairs, result.source, true);
        return;
      }
      if (modeRef.current === "live") {
        setTokens((prev) =>
          prev.map((tok) => {
            const m = result.pairs.find((p) => p.mint === tok.mint);
            return m ? applyLiveMetrics(tok, m) : tok;
          }),
        );
      }
    } catch {
      // Offline / API down: keep last known prices (or stay in SIM on first load).
    }
  };

  /* auto-detect real prices once on load; poll every 12s while LIVE */
  useEffect(() => {
    if (!userToggledRef.current) void pollLive(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode !== "live") return;
    const id = setInterval(() => {
      void pollLive(false);
    }, 12_000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode]);

  const switchToLive = async () => {
    userToggledRef.current = true;
    setMode("live");
    modeRef.current = "live";
    try {
      const result = await fetchLivePairs(watchlistRef.current);
      livePairsRef.current = result.pairs;
      startLiveSession(result.pairs, result.source, true);
    } catch {
      setMode("sim");
      modeRef.current = "sim";
      pushLog([
        {
          id: ++logIdRef.current,
          time: timeLabel(),
          action: "SYS",
          token: "—",
          detail: "LIVE недоступен (нет сети/API) — остался SIM",
        },
      ]);
    }
  };

  const switchToSim = () => {
    userToggledRef.current = true;
    setMode("sim");
    modeRef.current = "sim";
    resetSim();
  };

  const resetSim = () => {
    const fresh = createInitialTokens();
    const freshAccount = createInitialAccount(fresh);
    setTokens(fresh);
    setAccount(freshAccount);
    setPositions(freshAccount.positions);
    setLog(createInitialLog());
    setMarkers([
      { tokenId: "chompy", side: "BUY", candleIndex: 72 },
      { tokenId: "chompy", side: "BUY", candleIndex: 88 },
    ]);
    setFocusId("dizzle");
    setTick(0);
    setRotation(0);
    setPairsScanned(181);
    setSignalsPerSec(66);
    setPassed(8);
    setBlocked(6);
    lastBuyTickRef.current = -99;
    prevVerdictRef.current = "BLOCK";
    userFocusUntilRef.current = 0;
    setRunning(true);
  };

  const reset = () => {
    if (modeRef.current === "live") {
      // Re-fetch so watchlist edits apply; merge is already consumed, so
      // this starts a fresh $30 paper session (pollLive keeps the old
      // session untouched if the fetch fails).
      void pollLive(true);
      setRunning(true);
    } else {
      resetSim();
    }
  };

  const focusToken = (id: string) => {
    setFocusId(id);
    userFocusUntilRef.current = tick + 12;
    prevVerdictRef.current = "";
  };

  const addToWatchlist = (e: FormEvent) => {
    e.preventDefault();
    const mint = wlInput.trim();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) {
      setWlError("Нужен корректный Solana mint (32–44 символа base58)");
      return;
    }
    if (watchlist.includes(mint)) {
      setWlError("Уже в watchlist");
      return;
    }
    const next = [...watchlist, mint].slice(-12);
    setWatchlist(next);
    watchlistRef.current = next;
    saveWatchlist(next);
    setWlInput("");
    setWlError("");
  };

  const removeFromWatchlist = (mint: string) => {
    const next = watchlist.filter((m) => m !== mint);
    setWatchlist(next);
    watchlistRef.current = next;
    saveWatchlist(next);
  };

  /* ---------------------------------------------------------- derived UI */

  const focused = tokens.find((t) => t.id === focusId) ?? tokens[0];
  const verdict = evaluateToken(focused);
  const equity = useMemo(
    () =>
      account.cash +
      positions.reduce((sum, p) => {
        const tk = tokens.find((x) => x.id === p.tokenId);
        return sum + (tk ? tk.price * p.quantity : p.cost);
      }, 0),
    [account.cash, positions, tokens],
  );
  const growth = equity / account.startCapital;
  const winRate = account.trades > 0 ? (account.wins / account.trades) * 100 : 0;
  const mainPosition = positions[0];
  const mainToken = mainPosition ? tokens.find((t) => t.id === mainPosition.tokenId) : undefined;
  const mainPnlPct =
    mainPosition && mainToken ? ((mainToken.price - mainPosition.entryPrice) / mainPosition.entryPrice) * 100 : 0;

  const monthDay = now.toLocaleDateString("en-US", { month: "short", day: "2-digit" });
  const clock = now.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const chartChange =
    focused.candles.length > 24
      ? ((focused.price - focused.candles[focused.candles.length - 24].close) /
          focused.candles[focused.candles.length - 24].close) *
        100
      : focused.tickChangePct;

  return (
    <div className="astra-root">
      {/* -------------------------------------------------------- header */}
      <header className="astra-header">
        <div className="astra-brand">
          <div className="astra-logo-box">
            <KnotLogo size={30} />
          </div>
          <div>
            <div className="astra-title">
              ChatGPT Astra 6.3 <span>Trading Desk</span>
            </div>
            <div className="astra-subtitle">
              <i className={`live-dot${mode === "live" ? "" : " amber"}`} />
              {monthDay} {clock} ·{" "}
              {mode === "live"
                ? `LIVE · DexScreener${lastPoll ? ` · обновлено ${lastPoll.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : ""} · fresh memes · spot`
                : "live session · fresh memes · spot · цены демо (SIM)"}
            </div>
          </div>
        </div>

        <div className="astra-header-right">
          <div className="astra-controls">
            <button
              className="astra-control-btn"
              onClick={() => setRunning((r) => !r)}
              aria-label={running ? "Pause engine" : "Run engine"}
              title={running ? "Pause" : "Run"}
            >
              {running ? <PauseIcon /> : <PlayIcon />}
              <span>{running ? "Pause" : "Run"}</span>
            </button>
            <div className="astra-speed" role="group" aria-label="Data source: simulation or live DexScreener prices">
              <button className={mode === "sim" ? "active" : ""} onClick={switchToSim} aria-pressed={mode === "sim"}>
                SIM
              </button>
              <button className={mode === "live" ? "active live" : ""} onClick={() => void switchToLive()} aria-pressed={mode === "live"}>
                LIVE
              </button>
            </div>
            <div className="astra-speed" role="group" aria-label="Simulation speed">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  className={speed === s ? "active" : ""}
                  onClick={() => setSpeed(s)}
                  aria-pressed={speed === s}
                >
                  {s}×
                </button>
              ))}
            </div>
            <button className="astra-control-btn" onClick={reset} title="Reset demo to $30" aria-label="Reset demo">
              <ResetIcon />
              <span>Reset</span>
            </button>
          </div>

          <div className="astra-balance">
            <div className="astra-balance-label">BALANCE</div>
            <div className="astra-balance-value">{fmtUsd(equity)}</div>
            <div className="astra-balance-sub">
              {growth.toFixed(1)}× from ${SESSION.startCapital} · {account.trades} trades · {account.wins}W/
              {account.trades - account.wins}L
            </div>
          </div>
        </div>
      </header>

      {/* ------------------------------------------------------- wheel panel */}
      <section className="astra-panel astra-wheel-panel">
        <div className="astra-wheel-left">
          <div className="astra-panel-caption">ASTRA WHEEL · 10 AGENTS · {tokens.length} FRESH MEMES</div>

          <div className="astra-stat">
            <span className="astra-stat-label">PAIRS SCANNED</span>
            <span className="astra-stat-value">{pairsScanned}</span>
          </div>
          <div className="astra-stat">
            <span className="astra-stat-label">SIGNALS / SEC</span>
            <span className="astra-stat-value">{signalsPerSec}</span>
          </div>
          <div className="astra-stat">
            <span className="astra-stat-label">PASSED</span>
            <span className="astra-stat-value green">{passed}</span>
          </div>
          <div className="astra-stat">
            <span className="astra-stat-label">BLOCKED</span>
            <span className="astra-stat-value red">{blocked}</span>
          </div>
          <div className="astra-stat">
            <span className="astra-stat-label">CONSENSUS</span>
            <span className="astra-stat-value amber">{verdict.consensus.toFixed(2)}</span>
          </div>

          <div className="astra-transmitting">
            <div className="astra-transmitting-label">{running ? "TRANSMITTING" : "PAUSED"}</div>
            <div className="astra-transmitting-main">
              RUG CHECK <span>score {focused.agentScores[1].toFixed(2)}</span>
            </div>
            <div className="astra-transmitting-sub">
              {focused.source === "live"
                ? `${focused.name} · liq ${fmtUsd(focused.liquidity)} · txns24h ${(focused.txns24h ?? 0).toLocaleString("en-US")} · пара ${focused.ageDays ?? "—"}д`
                : `${focused.name} · liq ${fmtUsd(focused.liquidity)} · holders ${focused.holders.toLocaleString("en-US")}`}
            </div>
          </div>

          <form className="astra-watchlist" onSubmit={addToWatchlist}>
            <div className="astra-watchlist-label">WATCHLIST · LIVE TOKENS</div>
            <div className="astra-watchlist-row">
              <input
                value={wlInput}
                onChange={(e) => {
                  setWlInput(e.target.value);
                  setWlError("");
                }}
                placeholder="Solana mint адрес…"
                aria-label="Solana mint address"
                spellCheck={false}
                className="astra-watchlist-input"
              />
              <button type="submit" className="astra-watchlist-add" aria-label="Add mint to watchlist">
                +
              </button>
            </div>
            {wlError && <div className="astra-watchlist-error">{wlError}</div>}
            {watchlist.length > 0 && (
              <div className="astra-watchlist-chips">
                {watchlist.map((mint) => (
                  <span key={mint} className="astra-wl-chip" title={mint}>
                    {mint.slice(0, 4)}…{mint.slice(-4)}
                    <button
                      type="button"
                      onClick={() => removeFromWatchlist(mint)}
                      aria-label={`Remove ${mint} from watchlist`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            <div className="astra-watchlist-hint">
              {watchlist.length
                ? "LIVE берёт эти токены; правки применятся при следующем LIVE/Reset"
                : "пусто = trending-лента DexScreener (liq ≥ $50K)"}
            </div>
          </form>
        </div>

        <div className="astra-wheel-center">
          <div className="astra-wheel" aria-label="Token wheel">
            <div className="astra-wheel-ring ring-a" />
            <div className="astra-wheel-ring ring-b" />
            <div className="astra-wheel-ring ring-c" />

            {tokens.map((token, i) => {
              const angle = ((i * 360) / tokens.length + rotation) * (Math.PI / 180);
              const left = 50 + 41 * Math.cos(angle);
              const top = 50 + 41 * Math.sin(angle);
              const isFocus = token.id === focusId;
              const hasPosition = positions.some((p) => p.tokenId === token.id);
              return (
                <button
                  key={token.id}
                  className={`astra-node ${isFocus ? "focused" : ""}`}
                  style={{ left: `${left}%`, top: `${top}%` }}
                  onClick={() => focusToken(token.id)}
                  aria-label={`Focus ${token.name}, price ${fmtPrice(token.price)}`}
                  title={`${token.name} · ${fmtPrice(token.price)} · vol ${fmtCompact(token.volume24h)}`}
                >
                  <span
                    className="astra-node-bubble"
                    style={{
                      background: token.color,
                      transform: `translate(-50%, -50%) rotate(${-rotation}deg)`,
                    }}
                  >
                    {token.short}
                    {hasPosition && <i className="astra-node-pos" />}
                  </span>
                  <span
                    className="astra-node-label"
                    style={{ transform: `translate(-50%, 0) rotate(${-rotation}deg)` }}
                  >
                    <b>{token.name}</b>
                    <small className={token.tickChangePct >= 0 ? "up" : "down"}>
                      {token.tickChangePct >= 0 ? "+" : ""}
                      {token.tickChangePct.toFixed(1)}%
                    </small>
                  </span>
                </button>
              );
            })}

            <div className="astra-wheel-core">
              <KnotLogo size={64} />
            </div>
          </div>

          <div className="astra-agents" aria-label="Agent votes for the focused token">
            {AGENTS.map((agent, i) => {
              const score = focused.agentScores[i];
              const cls = score >= 0.62 ? "ok" : score >= 0.45 ? "mid" : "bad";
              return (
                <span key={agent.id} className={`astra-agent ${cls}`} title={`${agent.label}: ${score.toFixed(2)}`}>
                  <i />
                  {agent.short}
                </span>
              );
            })}
          </div>
          <div className="astra-wheel-hint">Клик по токену — фокус на него · колесо крутится, агенты голосуют</div>
        </div>

        <div className="astra-wheel-right">
          <div className="astra-spinning">
            <i className={running ? "spin-dot" : ""} /> {running ? "spinning" : "paused"}
          </div>
          <div className="astra-panel-caption">ASTRA VERDICT</div>

          <div className={`astra-verdict-pill verdict-${verdict.kind.toLowerCase()}`}>{verdict.kind}</div>
          <div className="astra-verdict-reason">{verdict.reason}</div>
          <div className="astra-verdict-detail">{verdict.detail}</div>

          {mainPosition && mainToken ? (
            <div className="astra-position-card">
              <div className="astra-position-label">POSITION</div>
              <div className="astra-position-token" style={{ color: mainToken.color }}>
                ● {mainToken.name}
              </div>
              <div className="astra-position-rows">
                <span>entry</span>
                <b>{fmtPrice(mainPosition.entryPrice)}</b>
                <span>size</span>
                <b>{mainPosition.sizePct}%</b>
                <span>now</span>
                <b className={mainPnlPct >= 0 ? "green" : "red"}>
                  {mainPnlPct >= 0 ? "+" : "−"}
                  {Math.abs(mainPnlPct).toFixed(1)}%
                </b>
                <span>price</span>
                <b>{fmtPrice(mainToken.price)}</b>
              </div>
              <div className="astra-position-bar">
                <i
                  className={mainPnlPct < 0 ? "neg" : ""}
                  style={{ width: `${Math.max(2, Math.min(100, ((mainPnlPct + 8) / 20) * 100))}%` }}
                />
              </div>
              <div className="astra-position-foot">
                <span>TP +12%</span>
                <span>SL −8%</span>
              </div>
            </div>
          ) : (
            <div className="astra-position-card empty">
              <div className="astra-position-label">POSITION</div>
              <div className="astra-position-empty">
                Нет открытой позиции.
                <br />
                Жду BUY при consensus ≥ 0.78.
              </div>
            </div>
          )}

          <div className="astra-session-stats">
            <div>
              <span>win rate</span>
              <b>{winRate.toFixed(0)}%</b>
            </div>
            <div>
              <span>best trade</span>
              <b>+{fmtUsd(account.bestTrade)}</b>
            </div>
            <div>
              <span>growth</span>
              <b>{growth.toFixed(1)}×</b>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------- bottom row */}
      <section className="astra-bottom">
        <div className="astra-panel astra-chart-panel">
          <div className="astra-chart-head">
            <span className="astra-chart-pair">
              <i style={{ background: focused.color }} /> {focused.name.replace("$", "")}/SOL
            </span>
            <span className="astra-chart-meta">{mode === "live" ? "DEX · SOLANA · LIVE" : "1m · SPOT"}</span>
            <span className="astra-chart-last">
              last <b>{fmtPrice(focused.price)}</b>{" "}
              <span className={chartChange >= 0 ? "up" : "down"}>
                {chartChange >= 0 ? "+" : "−"}
                {Math.abs(chartChange).toFixed(2)}%
              </span>
            </span>
            <span className="astra-chart-vol">vol ${fmtCompact(focused.volume24h)}</span>
          </div>
          <CandleChart token={focused} markers={markers} nowMs={now.getTime()} />
        </div>

        <div className="astra-panel astra-log-panel">
          <div className="astra-log-head">
            <span>
              <b>$</b> tail -f wheel.log
            </span>
            <span>{log.length} lines</span>
          </div>
          <div className="astra-log" ref={logBoxRef} aria-live="off">
            {log.map((line) => (
              <div key={line.id} className="astra-log-line">
                <span className="astra-log-time">{line.time.slice(0, 5)}</span>
                <span className={`astra-log-action act-${line.action.toLowerCase()}`}>{line.action}</span>
                <span className="astra-log-token">{line.token}</span>
                <span className="astra-log-detail">{line.detail}</span>
              </div>
            ))}
          </div>
          <div className="astra-log-foot">
            <span className={running ? "on" : ""}>● {running ? "LIVE" : "PAUSED"}</span>
            <span>tick #{tick}</span>
            <span>paper · no real orders</span>
          </div>
        </div>
      </section>

      <footer className="astra-footer">
        Astra Trading Desk — paper-интерфейс: портфель виртуальный, ордера никуда не отправляются, кошелёк не
        подключается. В режиме LIVE цены настоящие (DexScreener, Solana), но rug score — лишь эвристика по
        ликвидности и возрасту пары. Свежие мемкоины — экстремальный риск: большинство токенов умирает за минуты,
        любой токен может упасть в ноль за секунды. Это не финансовая рекомендация.
      </footer>
    </div>
  );
}
