import "./polyfills";
import "./local-api";

import { createRoot } from "react-dom/client";
import TradingDashboard from "@/app/trading-dashboard";
import "@/app/globals.css";

const container = document.getElementById("root");
if (!container) {
  throw new Error("Корневой элемент не найден");
}

createRoot(container).render(<TradingDashboard />);
