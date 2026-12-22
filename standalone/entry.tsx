import { createRoot } from "react-dom/client";
import AstraDashboard from "../src/app/astra-dashboard";
import "./globals-standalone.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(<AstraDashboard />);
}
