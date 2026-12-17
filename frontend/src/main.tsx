// theme.css 必須第一個 import（DESIGN-SYSTEM §14）
import "./theme.css";

// 自架字型，不走 Google Fonts CDN（DESIGN-SYSTEM §2）
import "@fontsource-variable/inter"; // family: 'Inter Variable'
import "@fontsource/inter/400.css"; // static fallback, family: 'Inter'
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "@fontsource/inter/700.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./lib/i18n";
import { App } from "./app/App";

const container = document.getElementById("root");
if (!container) throw new Error("找不到 #root 節點");

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
