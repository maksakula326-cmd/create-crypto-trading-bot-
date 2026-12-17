import { desc, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { db } from "@/db";
import { ensureSchema } from "@/db/ensure";
import { botSettings, trades } from "@/db/schema";
import { getLiveTradingStatus } from "@/lib/bybit";
import {
  EXCHANGE,
  getMarketBoard,
  getMarketSnapshot,
  SUPPORTED_PAIRS,
  type ChartRange,
  type TradingPair,
} from "@/lib/market";

export const dynamic = "force-dynamic";

const supportedRanges: ChartRange[] = ["1D", "1W", "1M"];

export async function GET(request: NextRequest) {
  try {
    await ensureSchema();
    await db.insert(botSettings).values({ id: 1 }).onConflictDoNothing();
    const [settings] = await db
      .select()
      .from(botSettings)
      .where(eq(botSettings.id, 1))
      .limit(1);

    if (!settings) {
      return Response.json({ error: "Не удалось загрузить настройки бота" }, { status: 500 });
    }

    const pair = SUPPORTED_PAIRS.includes(settings.pair as TradingPair)
      ? (settings.pair as TradingPair)
      : "BTC/USDT";
    const requestedRange = request.nextUrl.searchParams.get("range") as ChartRange | null;
    const range = requestedRange && supportedRanges.includes(requestedRange) ? requestedRange : "1D";

    const [market, markets, recentTrades] = await Promise.all([
      getMarketSnapshot(pair, range),
      getMarketBoard(),
      db.select().from(trades).orderBy(desc(trades.createdAt)).limit(12),
    ]);

    const quantity = Number(settings.positionQuantity);
    const entryPrice = Number(settings.entryPrice);
    const realizedPnl = Number(settings.realizedPnl);
    const availableBalance = Number(settings.availableBalance);
    const unrealizedPnl = quantity > 0 ? (market.price - entryPrice) * quantity : 0;
    const equity = availableBalance + quantity * market.price;
    const liveTrading = getLiveTradingStatus();

    return Response.json({
      exchange: EXCHANGE,
      liveTrading,
      settings: {
        status: settings.status,
        pair,
        strategy: settings.strategy,
        riskProfile: settings.riskProfile,
        budget: Number(settings.budget),
        capital: Number(settings.capital),
        availableBalance,
        positionQuantity: quantity,
        entryPrice,
        lastTradeAt: settings.lastTradeAt,
      },
      market,
      markets,
      trades: recentTrades.map((trade) => ({
        ...trade,
        price: Number(trade.price),
        quantity: Number(trade.quantity),
        amount: Number(trade.amount),
        pnl: Number(trade.pnl),
      })),
      summary: {
        equity,
        realizedPnl,
        unrealizedPnl,
        totalPnl: realizedPnl + unrealizedPnl,
        totalTrades: settings.totalTrades,
        winningTrades: settings.winningTrades,
        winRate: settings.totalTrades > 0 ? (settings.winningTrades / settings.totalTrades) * 100 : 0,
      },
    });
  } catch (error) {
    console.error("Dashboard API error:", error);
    return Response.json({ error: "Не удалось загрузить данные панели" }, { status: 500 });
  }
}
