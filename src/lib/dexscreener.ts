import type { LiveMetrics } from "./astra-engine";

/**
 * Public DexScreener API client (browser-side, no API key needed).
 *
 * Strategy:
 *  1. Take fresh Solana tokens from the public "latest boosted" feed
 *     (token-boosts/latest) — this matches the "fresh memes" wheel idea
 *     and needs no hard-coded addresses.
 *  2. If that feed is unavailable, fall back to a small list of
 *     well-known Solana meme mints.
 *  3. Fetch pair data for those mints and keep the most liquid Solana
 *     pair per token, normalised into LiveMetrics.
 *
 * Everything fails soft: callers fall back to the built-in simulation
 * when the network or API is unreachable (offline, blocked, rate-limited).
 */

const API = "https://api.dexscreener.com";

/** Well-known Solana meme mints used only as a fallback source. */
const FALLBACK_MINTS = [
  "EKpQGSJtjMFqKZ9KSHrut3kRoccgfP8rZyUtpQoH", // WIF
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // POPCAT
  "MEW1gQWJ3nEXg2LK7cy2NJZPSnZZ9N3KqBZf5DQExqB", // MEW
  "ukHH6c7MCy7EDs135rP8fZDLCFVrk2jRxChyKkPzvvm", // BOME
  "DezXAZ8z7PnrnRJUzGgXeXdAaDvszzbWUybUJcFtwbAc4", // BONK
];

type AnyRecord = Record<string, unknown>;

function asRecord(value: unknown): AnyRecord {
  return value && typeof value === "object" ? (value as AnyRecord) : {};
}

function num(container: AnyRecord, key: string): number {
  const v = Number(container[key]);
  return Number.isFinite(v) ? v : 0;
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url, {
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error(`DexScreener HTTP ${response.status}`);
  return response.json();
}

function parsePair(raw: unknown): { metrics: LiveMetrics; liquidity: number } | null {
  const pair = asRecord(raw);
  if (pair.chainId !== "solana") return null;
  const base = asRecord(pair.baseToken);
  const mint = String(base.address ?? "");
  const price = Number(pair.priceUsd);
  if (!mint || !Number.isFinite(price) || price <= 0) return null;

  const txns = asRecord(pair.txns);
  const volume = asRecord(pair.volume);
  const change = asRecord(pair.priceChange);
  const liquidity = asRecord(pair.liquidity);
  const txnsH1 = asRecord(txns.h1);
  const txns24 = asRecord(txns.h24);

  const metrics: LiveMetrics = {
    mint,
    symbol: String(base.symbol ?? "?"),
    tokenName: String(base.name ?? base.symbol ?? "?"),
    price,
    volume24h: num(volume, "h24"),
    volumeH1: num(volume, "h1"),
    liquidityUsd: num(liquidity, "usd"),
    changeM5: num(change, "m5"),
    changeH1: num(change, "h1"),
    changeH24: num(change, "h24"),
    buysH1: num(txnsH1, "buys"),
    sellsH1: num(txnsH1, "sells"),
    buys24: num(txns24, "buys"),
    sells24: num(txns24, "sells"),
    createdAt: typeof pair.pairCreatedAt === "number" ? pair.pairCreatedAt : null,
    url: String(pair.url ?? ""),
  };
  return { metrics, liquidity: metrics.liquidityUsd };
}

async function fetchPairsForMints(mints: string[]): Promise<LiveMetrics[]> {
  if (!mints.length) return [];
  const url = `${API}/latest/dex/tokens/${mints.join(",")}`;
  const json = asRecord(await fetchJson(url));
  const pairs = Array.isArray(json.pairs) ? json.pairs : [];

  const bestByMint = new Map<string, { metrics: LiveMetrics; liquidity: number }>();
  for (const raw of pairs) {
    const parsed = parsePair(raw);
    if (!parsed) continue;
    const current = bestByMint.get(parsed.metrics.mint);
    if (!current || parsed.liquidity > current.liquidity) {
      bestByMint.set(parsed.metrics.mint, parsed);
    }
  }
  return [...bestByMint.values()]
    .sort((a, b) => b.liquidity - a.liquidity)
    .slice(0, 8)
    .map((entry) => entry.metrics);
}

async function fetchTrendingSolanaMints(): Promise<string[]> {
  const json: unknown = await fetchJson(`${API}/token-boosts/latest/v1`);
  const list = Array.isArray(json) ? json : Array.isArray(asRecord(json).tokens) ? (asRecord(json).tokens as unknown[]) : [];
  const mints: string[] = [];
  for (const item of list) {
    const entry = asRecord(item);
    if (entry.chainId !== "solana") continue;
    const address = String(entry.tokenAddress ?? "");
    if (address && !mints.includes(address)) mints.push(address);
    if (mints.length >= 12) break;
  }
  return mints;
}

/**
 * Fetch up to 8 real Solana meme tokens with normalised metrics.
 * Throws when no usable data is available so callers can stay in SIM mode.
 */
export async function fetchLivePairs(): Promise<LiveMetrics[]> {
  try {
    const mints = await fetchTrendingSolanaMints();
    if (mints.length >= 4) {
      const pairs = await fetchPairsForMints(mints);
      if (pairs.length >= 4) return pairs;
    }
  } catch {
    // Boosted feed unavailable — try the fallback mint list below.
  }
  const fallback = await fetchPairsForMints(FALLBACK_MINTS);
  if (fallback.length >= 2) return fallback;
  throw new Error("DexScreener returned no usable Solana pairs");
}