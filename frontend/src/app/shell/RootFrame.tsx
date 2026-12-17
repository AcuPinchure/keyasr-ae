import { Outlet } from "react-router";

import { Header } from "./Header";
import { OfflineBanner } from "./OfflineBanner";

/**
 * DESIGN-SYSTEM §7.1 / LAYOUT §4。
 *
 * `<main>` 的 `overflow-hidden` 是刻意的 — **每個頁面自己管理捲動區域**，
 * 不讓整份文件捲動。
 */
export function RootFrame() {
  return (
    <div className="size-full grid grid-rows-[auto_auto_1fr] grid-cols-1">
      <Header className="px-5 py-4" />
      <OfflineBanner />
      <main className="size-full overflow-hidden">
        <Outlet />
      </main>
    </div>
  );
}
