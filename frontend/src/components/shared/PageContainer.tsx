import type { HTMLAttributes } from "react";

import { cn } from "@/lib/utils";

/**
 * DESIGN-SYSTEM §7.4 / LAYOUT §4.2 —— 頁面容器，自己管捲動。
 * 列表頁不套這個，改用 §7.5 的 article/header/footer 三段式。
 */
export function PageContainer({
  className,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn("size-full px-5 py-3 overflow-auto scrollbar-auto", className)}
      {...props}
    />
  );
}
