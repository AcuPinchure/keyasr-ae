import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

export interface ListFilterBarProps {
  /** `<h1>` 標題（base layer 已經給了 text-2xl font-bold）。 */
  title: ReactNode;
  /** 搜尋框、下拉篩選等，排在標題右側。 */
  children?: ReactNode;
  /** 靠最右的主要動作（每個畫面唯一的 gradient primary）。 */
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

/**
 * DESIGN-SYSTEM §7.5 的列表頁標頭：標題 + 篩選群組 + 右側主要動作。
 * 幾何（`px-5 pt-8 mb-4`）由使用端的 `<header>` 決定，這裡只管一列的排版。
 */
export function ListFilterBar({
  title,
  children,
  action,
  className,
  ...rest
}: ListFilterBarProps) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)} {...rest}>
      <h1 className="min-w-[160px] flex-1">{title}</h1>
      {children || action ? (
        <div className="flex flex-wrap items-center gap-2">
          {children}
          {action}
        </div>
      ) : null}
    </div>
  );
}
