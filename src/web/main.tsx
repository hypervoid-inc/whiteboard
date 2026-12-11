import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import { installTips } from "./tips.ts";
import "./styles/tokens.css";
import "./styles/kit.css";
import "./styles/app.css";

installTips();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
