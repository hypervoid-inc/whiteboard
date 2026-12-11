import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { installTips } from "./tips.ts";
import { startAnalytics } from "./analytics.ts";
import "./styles/tokens.css";
import "./styles/kit.css";
import "./styles/app.css";

installTips();
startAnalytics();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
