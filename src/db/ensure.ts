import { sql } from "drizzle-orm";
import { db } from "@/db";

/**
 * Идемпотентное создание таблиц при первом обращении к БД.
 * Нужно, чтобы standalone-сборка работала «из коробки»: пользователю не требуется
 * вручную выполнять `drizzle-kit push` перед первым запуском.
 */
const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS bot_settings (
    id SERIAL PRIMARY KEY,
    status VARCHAR(16) NOT NULL DEFAULT 'stopped',
    pair VARCHAR(20) NOT NULL DEFAULT 'BTC/USDT',
    strategy VARCHAR(32) NOT NULL DEFAULT 'momentum',
    risk_profile VARCHAR(16) NOT NULL DEFAULT 'balanced',
    budget NUMERIC(14, 2) NOT NULL DEFAULT '2500',
    capital NUMERIC(14, 2) NOT NULL DEFAULT '10000',
    available_balance NUMERIC(14, 2) NOT NULL DEFAULT '10000',
    position_quantity NUMERIC(24, 12) NOT NULL DEFAULT '0',
    entry_price NUMERIC(20, 8) NOT NULL DEFAULT '0',
    realized_pnl NUMERIC(14, 2) NOT NULL DEFAULT '0',
    total_trades INTEGER NOT NULL DEFAULT 0,
    winning_trades INTEGER NOT NULL DEFAULT 0,
    last_trade_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS trades (
    id SERIAL PRIMARY KEY,
    side VARCHAR(8) NOT NULL,
    pair VARCHAR(20) NOT NULL,
    price NUMERIC(20, 8) NOT NULL,
    quantity NUMERIC(24, 12) NOT NULL,
    amount NUMERIC(14, 2) NOT NULL,
    pnl NUMERIC(14, 2) NOT NULL DEFAULT '0',
    strategy VARCHAR(32) NOT NULL,
    order_id VARCHAR(64),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  // Миграция для баз, созданных более ранней версией схемы.
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS order_id VARCHAR(64)`,
] as const;

let schemaPromise: Promise<void> | null = null;

export function ensureSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      for (const statement of SCHEMA_STATEMENTS) {
        await db.execute(sql.raw(statement));
      }
    })().catch((error) => {
      // При неудаче сбрасываем кэш, чтобы следующий запрос попытался снова.
      schemaPromise = null;
      throw error;
    });
  }
  return schemaPromise;
}
