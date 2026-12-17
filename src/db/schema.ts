import {
  integer,
  numeric,
  pgTable,
  serial,
  timestamp,
  varchar,
} from "drizzle-orm/pg-core";

export const botSettings = pgTable("bot_settings", {
  id: serial("id").primaryKey(),
  status: varchar("status", { length: 16 }).notNull().default("stopped"),
  pair: varchar("pair", { length: 20 }).notNull().default("BTC/USDT"),
  strategy: varchar("strategy", { length: 32 }).notNull().default("momentum"),
  riskProfile: varchar("risk_profile", { length: 16 }).notNull().default("balanced"),
  budget: numeric("budget", { precision: 14, scale: 2 }).notNull().default("2500"),
  capital: numeric("capital", { precision: 14, scale: 2 }).notNull().default("10000"),
  availableBalance: numeric("available_balance", { precision: 14, scale: 2 }).notNull().default("10000"),
  positionQuantity: numeric("position_quantity", { precision: 24, scale: 12 }).notNull().default("0"),
  entryPrice: numeric("entry_price", { precision: 20, scale: 8 }).notNull().default("0"),
  realizedPnl: numeric("realized_pnl", { precision: 14, scale: 2 }).notNull().default("0"),
  totalTrades: integer("total_trades").notNull().default(0),
  winningTrades: integer("winning_trades").notNull().default(0),
  lastTradeAt: timestamp("last_trade_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const trades = pgTable("trades", {
  id: serial("id").primaryKey(),
  side: varchar("side", { length: 8 }).notNull(),
  pair: varchar("pair", { length: 20 }).notNull(),
  price: numeric("price", { precision: 20, scale: 8 }).notNull(),
  quantity: numeric("quantity", { precision: 24, scale: 12 }).notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  pnl: numeric("pnl", { precision: 14, scale: 2 }).notNull().default("0"),
  strategy: varchar("strategy", { length: 32 }).notNull(),
  orderId: varchar("order_id", { length: 64 }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
