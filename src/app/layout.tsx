import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Astra 6.3 Trading Desk — колесо из 10 агентов",
  description:
    "Paper-демо торгового стола в стиле Astra Wheel: 10 агентов голосуют по свежим мем-токенам Solana, вердикты BUY/BLOCK, живой график и журнал wheel.log. Без реальных ордеров.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ru">
      <body className="antialiased">{children}</body>
    </html>
  );
}
