/**
 * Astra Desk — simulation engine for the "wheel" trading desk.
 *
 * This is a PAPER / DEMO engine: it simulates a Solana fresh-meme scanner
 * with 10 voting agents. No real orders are ever placed and no wallet is
 * connected. Prices are synthetic random walks with token "personalities"
 * (some tokens are persistent rug risks, some are clean momentum runners).
 */

/* ------------------------------------------------------------------ types */

export interface Candle {
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface AgentDef {
  id: string;
  label: string;
  short: string;
}

export interface MemeToken {
  id: string;
  /** Display name, e.g. "$CHOMPY" */
  name: string;
  /** Two-letter bubble label, e.g. "CH" */
  short: string;
  color: string;
  price: number;
  /** % change of the last tick */
  tickChangePct: number;
  /** Smoothed momentum in [-1, 1] */
  momentum: number;
  holders: number;
  volume24h: number;
  liquidity: number;
  /** 0..1 — higher means cleaner contract */
  rugScore: number;
  volatility: number;
  bias: number;
  ath: number;
  hype: number;
  /** 10 scores in [0,1], aligned with AGENTS */
  agentScores: number[];
  candles: Candle[];
}

export type VerdictKind = "BUY" | "BLOCK" | "WATCH";

export interface Verdict {
  kind: VerdictKind;
  consensus: number;
  agreeCount: number;
  reason: string;
  detail: string;
}

export interface Position {
  tokenId: string;
  quantity: number;
  entryPrice: number;
  /** % of the starting capital spent, as shown on the desk */
  sizePct: number;
  cost: number;
  openedTick: number;
}

export interface TradeMarker {
  tokenId: string;
  side: "BUY" | "SELL";
  /** Index into the token candle array */
  candleIndex: number;
  pnlPct?: number;
}

export type LogAction = "BUY" | "SELL" | "BLOCK" | "WATCH" | "SYS";

export interface LogLine {
  id: number;
  time: string;
  action: LogAction;
  token: string;
  detail: string;
}

/* ---------------------------------------------------------------- agents */

export const AGENTS: AgentDef[] = [
  { id: "volume", label: "Volume", short: "VOL" },
  { id: "rug", label: "Rug Check", short: "RUG" },
  { id: "holders", label: "Holders", short: "HOLD" },
  { id: "momentum", label: "Momentum", short: "MOM" },
  { id: "liquidity", label: "Liquidity", short: "LIQ" },
  { id: "social", label: "Social", short: "SOC" },
  { id: "whale", label: "Whale Flow", short: "WHALE" },
  { id: "pattern", label: "Pattern", short: "PAT" },
  { id: "risk", label: "Risk", short: "RISK" },
  { id: "sentiment", label: "Sentiment", short: "SENT" },
];

export const RUG_AGENT = 1;

/* ------------------------------------------------------- seeded random */

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ------------------------------------------------------------ token seeds */

interface TokenSeed {
  id: string;
  name: string;
  short: string;
  color: string;
  price: number;
  holders: number;
  volume24h: number;
  liquidity: number;
  rugScore: number;
  volatility: number;
  bias: number;
  /** Path shape for the pre-generated chart history: first half drift, second half drift */
  pathFirst: number;
  pathSecond: number;
  seed: number;
}

const SEEDS: TokenSeed[] = [
  // CHOMPY starts mid-rally after a dip — the hero token of the desk.
  { id: "chompy", name: "$CHOMPY", short: "CH", color: "#ff8a3d", price: 0.01251, holders: 4820, volume24h: 912_000, liquidity: 68_000, rugScore: 0.93, volatility: 0.045, bias: 0.012, pathFirst: -0.012, pathSecond: 0.02, seed: 11 },
  // DIZZLE: loud volume, dirty contract — the wheel keeps BLOCKing it.
  { id: "dizzle", name: "$DIZZLE", short: "DI", color: "#ff4d6d", price: 0.00482, holders: 2130, volume24h: 1_480_000, liquidity: 21_000, rugScore: 0.38, volatility: 0.07, bias: -0.006, pathFirst: 0.006, pathSecond: -0.01, seed: 23 },
  { id: "boingo", name: "$BOINGO", short: "BO", color: "#ff6ba9", price: 0.00831, holders: 3560, volume24h: 640_000, liquidity: 44_000, rugScore: 0.81, volatility: 0.055, bias: 0.004, pathFirst: -0.004, pathSecond: 0.008, seed: 37 },
  { id: "snuff", name: "$SNUFF", short: "SN", color: "#4d7cff", price: 0.00217, holders: 1890, volume24h: 310_000, liquidity: 18_500, rugScore: 0.88, volatility: 0.05, bias: 0.002, pathFirst: 0.002, pathSecond: -0.004, seed: 41 },
  { id: "gizmo", name: "$GIZMO", short: "GI", color: "#a06bff", price: 0.00654, holders: 2740, volume24h: 520_000, liquidity: 31_000, rugScore: 0.67, volatility: 0.06, bias: -0.002, pathFirst: 0.008, pathSecond: -0.006, seed: 53 },
  { id: "kerflo", name: "$KERFLO", short: "KE", color: "#2fe6a8", price: 0.00339, holders: 1410, volume24h: 228_000, liquidity: 15_200, rugScore: 0.91, volatility: 0.04, bias: 0.006, pathFirst: -0.002, pathSecond: 0.006, seed: 67 },
  { id: "wobblz", name: "$WOBBLZ", short: "WO", color: "#4da3ff", price: 0.00512, holders: 3080, volume24h: 740_000, liquidity: 12_800, rugScore: 0.58, volatility: 0.075, bias: -0.004, pathFirst: -0.006, pathSecond: 0.002, seed: 71 },
  { id: "ploppy", name: "$PLOPPY", short: "PL", color: "#ffe14d", price: 0.00984, holders: 3975, volume24h: 585_000, liquidity: 39_400, rugScore: 0.84, volatility: 0.048, bias: 0.003, pathFirst: 0.004, pathSecond: -0.002, seed: 83 },
];

function buildHistory(seed: TokenSeed, count = 96): Candle[] {
  const rand = mulberry32(seed.seed * 7919);
  const candles: Candle[] = [];
  // Walk backwards from the live price so the chart ends exactly at `price`.
  let close = seed.price;
  const closes: number[] = [close];
  for (let i = 1; i < count; i++) {
    const progress = i / count; // 1 = now, 0 = start
    const drift = progress > 0.55 ? seed.pathSecond : -seed.pathFirst;
    const change = -(drift + (rand() - 0.5) * seed.volatility * 1.6);
    close = Math.max(0.00005, closes[i - 1] * (1 + change));
    closes.push(close);
  }
  closes.reverse();
  for (let i = 0; i < count; i++) {
    const open = i === 0 ? closes[0] * (1 + (rand() - 0.5) * 0.01) : closes[i - 1];
    const c = closes[i];
    const high = Math.max(open, c) * (1 + rand() * seed.volatility * 0.55);
    const low = Math.min(open, c) * (1 - rand() * seed.volatility * 0.55);
    const volume = (0.35 + Math.abs(c - open) / Math.max(open, 1e-9) * 6 + rand() * 0.4) * (i === count - 1 ? 2.2 : 1);
    candles.push({ open, high, low, close: c, volume });
  }
  return candles;
}

function initialAgentScores(seed: TokenSeed, rand: () => number): number[] {
  const base = [
    Math.min(0.97, seed.volume24h / 1_600_000 + 0.25),
    seed.rugScore,
    0.55 + seed.bias * 14,
    0.5 + seed.bias * 22,
    Math.min(0.95, seed.liquidity / 80_000 + 0.35),
    Math.min(0.95, seed.volume24h / 1_400_000 + 0.3),
    0.5 + seed.bias * 10,
    0.52 + seed.pathSecond * 12,
    Math.max(0.25, 1 - seed.volatility * 7),
    0.5 + seed.bias * 18,
  ];
  return base.map((v) => Math.min(0.98, Math.max(0.05, v + (rand() - 0.5) * 0.1)));
}

export function createInitialTokens(): MemeToken[] {
  return SEEDS.map((seed) => {
    const rand = mulberry32(seed.seed * 104729);
    const candles = buildHistory(seed);
    return {
      id: seed.id,
      name: seed.name,
      short: seed.short,
      color: seed.color,
      price: seed.price,
      tickChangePct: 0,
      momentum: Math.max(-1, Math.min(1, seed.bias * 30)),
      holders: seed.holders,
      volume24h: seed.volume24h,
      liquidity: seed.liquidity,
      rugScore: seed.rugScore,
      volatility: seed.volatility,
      bias: seed.bias,
      ath: Math.max(seed.price, ...candles.map((c) => c.high)),
      hype: 0.4 + rand() * 0.4,
      agentScores: initialAgentScores(seed, rand),
      candles,
    };
  });
}

/**
 * The demo session mirrors the screenshot: $30 start, $51.84 equity,
 * an open $CHOMPY position entered at 0.01124 (50% size) already +11%.
 */
export const SESSION = {
  startCapital: 30,
  equity: 51.84,
  trades: 7,
  wins: 6,
  bestTrade: 7,
  heroEntry: 0.01124,
  heroCost: 15,
};

export function createInitialAccount(tokens: MemeToken[]) {
  const hero = tokens.find((t) => t.id === "chompy")!;
  const quantity = SESSION.heroCost / SESSION.heroEntry;
  const positionValue = quantity * hero.price;
  const position: Position = {
    tokenId: "chompy",
    quantity,
    entryPrice: SESSION.heroEntry,
    sizePct: 50,
    cost: SESSION.heroCost,
    openedTick: -18,
  };
  return {
    cash: Math.max(0, SESSION.equity - positionValue),
    startCapital: SESSION.startCapital,
    trades: SESSION.trades,
    wins: SESSION.wins,
    bestTrade: SESSION.bestTrade,
    positions: [position],
  };
}

export type PaperAccount = ReturnType<typeof createInitialAccount>;

/* ------------------------------------------------------------- simulation */

const clamp01 = (v: number) => Math.min(0.98, Math.max(0.03, v));

/** Advance every token one tick. Returns new token objects. */
export function stepTokens(tokens: MemeToken[], rand: () => number = Math.random): MemeToken[] {
  return tokens.map((token) => {
    const roll = rand();
    let shock = 0;
    if (roll > 0.985) shock = 0.12 + rand() * 0.18; // whale pump
    else if (roll < 0.012) shock = -(0.1 + rand() * 0.16); // dump / mini-rug
    const noise = (rand() - 0.5) * 2 * token.volatility;
    const meanReversion = -token.momentum * 0.006;
    const change = token.bias + noise + shock + meanReversion;
    const price = Math.max(0.00002, token.price * (1 + change));
    const momentum = Math.max(-1, Math.min(1, token.momentum * 0.82 + change * 6));

    const holdersDelta = Math.round(change * 9000 + (rand() - 0.48) * 14);
    const holders = Math.max(120, token.holders + holdersDelta);
    const volume24h = Math.max(40_000, token.volume24h * (1 + Math.abs(change) * 2.2 + (rand() - 0.5) * 0.05));
    const liquidity = Math.max(6_000, token.liquidity * (1 + (rand() - 0.5) * 0.012 + change * 0.3));
    // Rug score mostly reflects the token's personality; it wobbles slowly.
    const rugScore = clamp01(token.rugScore + (rand() - 0.5) * 0.012 + (token.rugScore < 0.6 ? -0.002 : 0.001));
    const hype = clamp01(token.hype * 0.9 + Math.abs(change) * 3 + rand() * 0.05);

    const prev = token.candles[token.candles.length - 1];
    const open = prev ? prev.close : price;
    const candle: Candle = {
      open,
      high: Math.max(open, price) * (1 + rand() * token.volatility * 0.4),
      low: Math.min(open, price) * (1 - rand() * token.volatility * 0.4),
      close: price,
      volume: 0.4 + Math.abs(change) * 14 + rand() * 0.5,
    };
    const candles = [...token.candles.slice(-119), candle];

    const targets = [
      clamp01(0.25 + volume24h / 1_600_000 + Math.abs(change) * 1.5),
      rugScore,
      clamp01(0.5 + holdersDelta / 300),
      clamp01(0.5 + momentum * 0.45),
      clamp01(0.3 + liquidity / 85_000),
      clamp01(0.25 + hype * 0.7),
      clamp01(0.5 + (shock !== 0 ? shock * 2.4 : change * 3)),
      clamp01(0.45 + (price / token.ath - 0.85) * 1.6 + momentum * 0.18),
      clamp01(1 - token.volatility * 6.5 - Math.abs(change) * 1.4),
      clamp01(0.5 + momentum * 0.4 + hype * 0.12),
    ];
    const agentScores = token.agentScores.map((score, i) => {
      const target = i === RUG_AGENT ? rugScore : targets[i];
      return clamp01(score + (target - score) * 0.35 + (rand() - 0.5) * 0.03);
    });

    return {
      ...token,
      price,
      tickChangePct: change * 100,
      momentum,
      holders,
      volume24h,
      liquidity,
      rugScore,
      hype,
      ath: Math.max(token.ath, candle.high),
      agentScores,
      candles,
    };
  });
}

/* --------------------------------------------------------------- verdicts */

export function consensusOf(token: MemeToken): number {
  const weights = [1.1, 1.6, 1, 1.1, 0.9, 0.7, 0.8, 0.8, 1, 0.8];
  const sum = token.agentScores.reduce((acc, s, i) => acc + s * weights[i], 0);
  return Math.min(0.99, sum / weights.reduce((a, b) => a + b, 0));
}

export function evaluateToken(token: MemeToken): Verdict {
  const consensus = consensusOf(token);
  const agreeCount = token.agentScores.filter((s) => s >= 0.62).length;
  const rug = token.agentScores[RUG_AGENT];

  if (rug < 0.55) {
    const weakest = AGENTS.reduce(
      (worst, agent, i) => (token.agentScores[i] < token.agentScores[worst] ? i : worst),
      0,
    );
    return {
      kind: "BLOCK",
      consensus,
      agreeCount,
      reason: token.name,
      detail: `${AGENTS[weakest === RUG_AGENT ? 0 : weakest].label.toLowerCase()} · rug ${rug.toFixed(2)}`,
    };
  }
  if (consensus >= 0.78 && agreeCount >= 7) {
    const strongest = AGENTS.reduce(
      (best, _agent, i) => (token.agentScores[i] > token.agentScores[best] ? i : best),
      0,
    );
    return {
      kind: "BUY",
      consensus,
      agreeCount,
      reason: token.name,
      detail: `${agreeCount} agents agree · ${AGENTS[strongest].label.toLowerCase()} ${token.agentScores[strongest].toFixed(2)}`,
    };
  }
  if (token.momentum < -0.45) {
    return {
      kind: "BLOCK",
      consensus,
      agreeCount,
      reason: token.name,
      detail: "momentum fading · out",
    };
  }
  return {
    kind: "WATCH",
    consensus,
    agreeCount,
    reason: token.name,
    detail: `consensus ${consensus.toFixed(2)} · waiting`,
  };
}

/* ------------------------------------------------------------ log chatter */

const AMBIENT: Array<{ action: LogAction; detail: string }> = [
  { action: "WATCH", detail: "bonding curve 93% · migrating" },
  { action: "WATCH", detail: "fresh ATH · holders +91" },
  { action: "WATCH", detail: "LP unlocked · score 0.86" },
  { action: "BLOCK", detail: "top holders dropping · out" },
  { action: "WATCH", detail: "breakout · vol 4.1×" },
  { action: "WATCH", detail: "9 agents agree · score 0.88" },
  { action: "WATCH", detail: "whale wallet +$12K inflow" },
  { action: "BLOCK", detail: "dev wallet dumping · skip" },
  { action: "WATCH", detail: "volume +85% · 5m" },
  { action: "SYS", detail: "sniper bots detected · throttle" },
  { action: "WATCH", detail: "holders churn 2.1% · ok" },
  { action: "SYS", detail: "slot leader ok · 12ms" },
];

export function ambientLogLine(token: MemeToken, rand: () => number = Math.random): Omit<LogLine, "id" | "time"> {
  const pick = AMBIENT[Math.floor(rand() * AMBIENT.length)];
  return { action: pick.action, token: token.name, detail: pick.detail };
}

/** Pre-loaded log so the terminal looks alive on first paint (like the screenshot). */
export function createInitialLog(): LogLine[] {
  const lines: Array<[string, LogAction, string, string]> = [
    ["00:04", "BLOCK", "$DIZZLE", "size 40% · skip"],
    ["00:05", "BUY", "$WOBBLZ", "size 40%"],
    ["00:09", "BUY", "$CHOMPY", "size 50%"],
    ["00:11", "WATCH", "$GIZMO", "fresh ATH · holders +91"],
    ["00:12", "BUY", "$CHOMPY", "9 agents agree · score 0.88"],
    ["00:16", "BLOCK", "$WOBBLZ", "skip"],
    ["00:18", "BUY", "$KERFLO", "size 50%"],
    ["00:20", "WATCH", "$KERFLO", "momentum fading · out"],
    ["00:25", "BUY", "$BOINGO", "size 60%"],
    ["00:27", "SELL", "$BOINGO", "+$1.97 · time stop 20m"],
    ["00:30", "BUY", "$BOINGO", "breakout · vol 4.1×"],
    ["00:33", "SELL", "$BOINGO", "+$1.97"],
    ["00:37", "SELL", "$BOINGO", "time stop 20m"],
    ["00:41", "BUY", "$CHOMPY", "volume +85% · 5m"],
    ["00:44", "BLOCK", "$DIZZLE", "size 50%"],
    ["00:45", "BUY", "$CHOMPY", "9 agents agree · score 0.92"],
  ];
  return lines.map(([time, action, token, detail], i) => ({ id: i + 1, time, action, token, detail }));
}

/* -------------------------------------------------------------- formatting */

export function fmtPrice(value: number): string {
  if (value >= 1) return value.toFixed(3);
  return value.toFixed(5);
}

export function fmtUsd(value: number): string {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });
}

export function fmtCompact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return value.toFixed(0);
}
