import { eq } from "drizzle-orm";
import { db } from "@/db";
import { ensureSchema } from "@/db/ensure";
import { botSettings, trades } from "@/db/schema";
import { getLiveTradingStatus, newOrderLinkId, placeSpotMarketOrder } from "@/lib/bybit";
import { SUPPORTED_PAIRS, getMarketSnapshot, type TradingPair } from "@/lib/market";

export const dynamic = "force-dynamic";

const riskThresholds = {
  conservative: { takeProfit: 0.008, stopLoss: 0.006 },
  balanced: { takeProfit: 0.014, stopLoss: 0.01 },
  aggressive: { takeProfit: 0.024, stopLoss: 0.016 },
} as const;

function money(value: number) {
  return value.toFixed(2);
}

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json().catch(() => ({}));
    const action = body && typeof body === "object" ? (body as Record<string, unknown>).action : undefined;

    await ensureSchema();
    await db.insert(botSettings).values({ id: 1 }).onConflictDoNothing();
    const [settings] = await db.select().from(botSettings).where(eq(botSettings.id, 1)).limit(1);
    if (!settings) {
      return Response.json({ error: "Настройки бота недоступны" }, { status: 500 });
    }

    const pair = SUPPORTED_PAIRS.includes(settings.pair as TradingPair)
      ? (settings.pair as TradingPair)
      : "BTC/USDT";
    const market = await getMarketSnapshot(pair, "1D");
    const now = new Date();
    const quantity = Number(settings.positionQuantity);
    const entryPrice = Number(settings.entryPrice);
    const availableBalance = Number(settings.availableBalance);
    const live = getLiveTradingStatus().enabled;
    const thresholds = riskThresholds[
      settings.riskProfile in riskThresholds
        ? (settings.riskProfile as keyof typeof riskThresholds)
        : "balanced"
    ];
    const strategyTarget = settings.strategy === "mean_reversion" ? 0.72 : settings.strategy === "breakout" ? 1.3 : 1;
    const takeProfit = thresholds.takeProfit * strategyTarget;
    const stopLoss = thresholds.stopLoss * (settings.strategy === "mean_reversion" ? 0.8 : 1);

    if (action !== "close" && settings.status !== "running") {
      return Response.json({ ok: true, trade: null, marketPrice: market.price, reason: "stopped" });
    }

    if (action === "close" && quantity <= 0) {
      return Response.json({ ok: true, trade: null, marketPrice: market.price, reason: "no-position" });
    }

    const shouldClose =
      action === "close" ||
      (quantity > 0 &&
        ((market.price - entryPrice) / entryPrice >= takeProfit ||
          (market.price - entryPrice) / entryPrice <= -stopLoss));

    if (quantity > 0 && shouldClose) {
      let executionPrice = market.price;
      let executionQuantity = quantity;
      let orderId: string | null = null;

      if (live) {
        const execution = await placeSpotMarketOrder({
          symbol: pair.replace("/", ""),
          side: "Sell",
          qty: quantity.toFixed(12),
          orderLinkId: newOrderLinkId(),
        });
        if (execution.price > 0) executionPrice = execution.price;
        if (execution.quantity > 0) executionQuantity = execution.quantity;
        orderId = execution.orderId;
      }

      const amount = executionPrice * executionQuantity;
      const pnl = (executionPrice - entryPrice) * executionQuantity;
      await db.transaction(async (transaction) => {
        await transaction
          .update(botSettings)
          .set({
            availableBalance: money(availableBalance + amount),
            positionQuantity: "0",
            entryPrice: "0",
            realizedPnl: money(Number(settings.realizedPnl) + pnl),
            totalTrades: settings.totalTrades + 1,
            winningTrades: settings.winningTrades + (pnl > 0 ? 1 : 0),
            lastTradeAt: now,
            updatedAt: now,
          })
          .where(eq(botSettings.id, 1));
        await transaction.insert(trades).values({
          side: "SELL",
          pair,
          price: executionPrice.toFixed(8),
          quantity: executionQuantity.toFixed(12),
          amount: money(amount),
          pnl: money(pnl),
          strategy: settings.strategy,
          orderId,
          createdAt: now,
        });
      });

      return Response.json({
        ok: true,
        trade: {
          side: "SELL",
          pair,
          price: executionPrice,
          quantity: executionQuantity,
          amount,
          pnl,
          orderId,
          createdAt: now,
        },
        marketPrice: market.price,
        reason: action === "close" ? "manual-close" : "risk-target",
      });
    }

    if (quantity > 0) {
      return Response.json({ ok: true, trade: null, marketPrice: market.price, reason: "holding" });
    }

    const cooldownMs = 20_000;
    if (settings.lastTradeAt && now.getTime() - settings.lastTradeAt.getTime() < cooldownMs) {
      return Response.json({ ok: true, trade: null, marketPrice: market.price, reason: "cooldown" });
    }

    const orderAmount = Math.min(Number(settings.budget), availableBalance);
    if (orderAmount < 25) {
      return Response.json({ ok: true, trade: null, marketPrice: market.price, reason: "low-balance" });
    }

    let executionPrice = market.price;
    let boughtQuantity = orderAmount / market.price;
    let spentAmount = orderAmount;
    let orderId: string | null = null;

    if (live) {
      const execution = await placeSpotMarketOrder({
        symbol: pair.replace("/", ""),
        side: "Buy",
        qty: orderAmount.toFixed(2),
        quoteAmount: true,
        orderLinkId: newOrderLinkId(),
      });
      if (execution.price > 0) executionPrice = execution.price;
      if (execution.quantity > 0) boughtQuantity = execution.quantity;
      if (execution.amount > 0) spentAmount = execution.amount;
      orderId = execution.orderId;
    }

    await db.transaction(async (transaction) => {
      await transaction
        .update(botSettings)
        .set({
          availableBalance: money(availableBalance - spentAmount),
          positionQuantity: boughtQuantity.toFixed(12),
          entryPrice: executionPrice.toFixed(8),
          totalTrades: settings.totalTrades + 1,
          lastTradeAt: now,
          updatedAt: now,
        })
        .where(eq(botSettings.id, 1));
      await transaction.insert(trades).values({
        side: "BUY",
        pair,
        price: executionPrice.toFixed(8),
        quantity: boughtQuantity.toFixed(12),
        amount: money(spentAmount),
        pnl: "0.00",
        strategy: settings.strategy,
        orderId,
        createdAt: now,
      });
    });

    return Response.json({
      ok: true,
      trade: {
        side: "BUY",
        pair,
        price: executionPrice,
        quantity: boughtQuantity,
        amount: spentAmount,
        pnl: 0,
        orderId,
        createdAt: now,
      },
      marketPrice: market.price,
      reason: "signal-entry",
    });
  } catch (error) {
    console.error("Bot tick error:", error);
    const message = error instanceof Error ? error.message : "Не удалось выполнить шаг симуляции";
    return Response.json({ error: message }, { status: 500 });
  }
}
