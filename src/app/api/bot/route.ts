import { eq } from "drizzle-orm";
import { db } from "@/db";
import { ensureSchema } from "@/db/ensure";
import { botSettings } from "@/db/schema";
import { SUPPORTED_PAIRS, type TradingPair } from "@/lib/market";

export const dynamic = "force-dynamic";

const strategies = ["momentum", "mean_reversion", "breakout"] as const;
const riskProfiles = ["conservative", "balanced", "aggressive"] as const;

export async function POST(request: Request) {
  try {
    const body: unknown = await request.json();
    if (!body || typeof body !== "object") {
      return Response.json({ error: "Некорректный запрос" }, { status: 400 });
    }

    const payload = body as Record<string, unknown>;
    const action = payload.action;
    await ensureSchema();
    await db.insert(botSettings).values({ id: 1 }).onConflictDoNothing();
    const [settings] = await db.select().from(botSettings).where(eq(botSettings.id, 1)).limit(1);
    if (!settings) {
      return Response.json({ error: "Настройки бота недоступны" }, { status: 500 });
    }

    if (action === "start" || action === "stop") {
      await db
        .update(botSettings)
        .set({ status: action === "start" ? "running" : "stopped", updatedAt: new Date() })
        .where(eq(botSettings.id, 1));
      return Response.json({ ok: true, status: action === "start" ? "running" : "stopped" });
    }

    if (action !== "configure") {
      return Response.json({ error: "Неизвестная команда" }, { status: 400 });
    }

    const updates: {
      pair?: TradingPair;
      strategy?: (typeof strategies)[number];
      riskProfile?: (typeof riskProfiles)[number];
      budget?: string;
      updatedAt: Date;
    } = { updatedAt: new Date() };

    if (payload.pair !== undefined) {
      if (typeof payload.pair !== "string" || !SUPPORTED_PAIRS.includes(payload.pair as TradingPair)) {
        return Response.json({ error: "Выберите поддерживаемую торговую пару" }, { status: 400 });
      }
      if (Number(settings.positionQuantity) > 0 && payload.pair !== settings.pair) {
        return Response.json(
          { error: "Закройте открытую позицию перед сменой пары" },
          { status: 409 },
        );
      }
      updates.pair = payload.pair as TradingPair;
    }

    if (payload.strategy !== undefined) {
      if (typeof payload.strategy !== "string" || !strategies.includes(payload.strategy as (typeof strategies)[number])) {
        return Response.json({ error: "Неизвестная стратегия" }, { status: 400 });
      }
      updates.strategy = payload.strategy as (typeof strategies)[number];
    }

    if (payload.riskProfile !== undefined) {
      if (
        typeof payload.riskProfile !== "string" ||
        !riskProfiles.includes(payload.riskProfile as (typeof riskProfiles)[number])
      ) {
        return Response.json({ error: "Неизвестный уровень риска" }, { status: 400 });
      }
      updates.riskProfile = payload.riskProfile as (typeof riskProfiles)[number];
    }

    if (payload.budget !== undefined) {
      const budget = Number(payload.budget);
      if (!Number.isFinite(budget) || budget < 100 || budget > 5000) {
        return Response.json({ error: "Размер сделки должен быть от $100 до $5 000" }, { status: 400 });
      }
      updates.budget = budget.toFixed(2);
    }

    await db.update(botSettings).set(updates).where(eq(botSettings.id, 1));
    return Response.json({ ok: true });
  } catch (error) {
    console.error("Bot settings API error:", error);
    return Response.json({ error: "Не удалось сохранить настройки бота" }, { status: 500 });
  }
}
