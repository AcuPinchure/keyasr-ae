import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface ListPageSkeletonProps {
  /** 骨架列數，預設 8（LAYOUT §5.3）。 */
  rows?: number;
  /** 每一列的欄寬，用來對齊真實表格。 */
  columnWidths?: string[];
  className?: string;
}

const DEFAULT_COLUMNS = [
  "w-[28%]",
  "w-[75px]",
  "w-[10%]",
  "w-[6%]",
  "w-[10%]",
  "w-[12%]",
  "w-[14%]",
];

/**
 * 列表頁首次載入的骨架（DESIGN-SYSTEM §8.11 / LAYOUT §7）。
 * 形狀對得上真實表格：標頭列 + n 列資料，欄寬一致。
 * **不是 spinner、不是空白、不是空狀態圖。**
 */
export function ListPageSkeleton({
  rows = 8,
  columnWidths = DEFAULT_COLUMNS,
  className,
}: ListPageSkeletonProps) {
  return (
    <article className={cn("size-full flex flex-col", className)} aria-busy="true">
      <header className="px-5 pt-8 mb-4">
        <div className="flex items-center justify-between gap-3">
          <Skeleton className="h-8 w-40" />
          <div className="flex items-center gap-3">
            <Skeleton className="h-8 w-56" />
            <Skeleton className="h-8 w-24" />
            <Skeleton className="h-8 w-28" />
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-hidden px-5">
        <div className="w-full rounded-2xl bg-bg-card">
          {/* 標頭列：56px */}
          <div className="flex h-14 items-center gap-4 border-b-0.5 border-border-button bg-bg-title px-6 rounded-t-2xl">
            {columnWidths.map((w, i) => (
              <Skeleton key={i} className={cn("h-3", w)} />
            ))}
          </div>

          {Array.from({ length: rows }).map((_, row) => (
            <div
              key={row}
              className="flex items-center gap-4 border-b-0.5 border-border-button px-6 py-3 last:border-0"
            >
              {columnWidths.map((w, i) => (
                <Skeleton key={i} className={cn("h-4", w)} />
              ))}
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}
