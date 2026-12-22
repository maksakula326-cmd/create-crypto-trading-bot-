import { NextRequest } from "next/server";

/**
 * Optional Telegram alerts for paper trades.
 *
 * Configure on the SERVER (never in client code):
 *   TELEGRAM_BOT_TOKEN=...   token from @BotFather
 *   TELEGRAM_CHAT_ID=...     chat/user id to receive BUY/SELL alerts
 *
 * Without both variables the route is a no-op ({ configured: false }),
 * so the desk works exactly the same with or without Telegram.
 */
export const dynamic = "force-dynamic";

function clean(value: string): string {
  // Keep the message single-line and reasonably short.
  return value.replace(/\s+/g, " ").trim().slice(0, 200);
}

export async function POST(request: NextRequest) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return Response.json({ ok: false, configured: false });
  }

  let action = "";
  let symbol = "";
  let detail = "";
  try {
    const body = (await request.json()) as Record<string, unknown>;
    action = clean(String(body.action ?? ""));
    symbol = clean(String(body.token ?? ""));
    detail = clean(String(body.detail ?? ""));
  } catch {
    return Response.json({ ok: false, error: "bad json" }, { status: 400 });
  }
  if (!action || !symbol) {
    return Response.json({ ok: false, error: "action and token required" }, { status: 400 });
  }

  const text = `[Astra Desk] ${action} ${symbol}${detail ? ` — ${detail}` : ""}\n(paper trade, no real order)`;

  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(6000),
    });
    return Response.json({ ok: response.ok, configured: true });
  } catch {
    return Response.json({ ok: false, configured: true });
  }
}
