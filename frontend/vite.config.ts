/// <reference types="vitest/config" />
import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";

// 連接埠統一由 repo 根目錄的 .env 決定（見 README §連接埠），跟 docker-compose
// 讀的是同一份檔案 —— 否則 dev server 與 compose 兩邊的 port 會各走各的。
// 正式部署由後端容器直接提供打包後的 SPA，沒有獨立的前端容器；這裡只管 dev server。
// 前綴過濾成 KEYASR_，.env 裡的 JWT_SECRET / OPENROUTER_API_KEY 不會被讀進來。
// 不設 envDir，所以 import.meta.env 仍只認 VITE_*（建置期注入），行為不變。
const REPO_ROOT = path.resolve(__dirname, "..");

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, REPO_ROOT, "KEYASR_");
  const devPort = Number(env.KEYASR_DEV_PORT) || 5173;
  const backendPort = Number(env.KEYASR_BACKEND_PORT) || 8000;

  return {
    plugins: [react()],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    server: {
      port: devPort,
      proxy: {
        "/api": {
          target: `http://localhost:${backendPort}`,
          changeOrigin: true,
        },
      },
    },
    test: {
      globals: true,
      environment: "jsdom",
      setupFiles: ["./src/test/setup.ts"],
      css: false,
      include: ["src/**/*.{test,spec}.{ts,tsx}"],
    },
  };
});
