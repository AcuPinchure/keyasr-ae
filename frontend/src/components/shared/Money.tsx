import { formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface MoneyProps {
  /** 後端的金額字串（`"12.480000"`）。 */
  value: string | null | undefined;
  /** 沒有值時顯示什麼，預設破折號。 */
  fallback?: string;
  /** 附加在金額後的記號（列表頁的預估值用 `*`）。 */
  suffix?: string;
  className?: string;
}

/** 金額字串 → `$12.48`，等寬數字（LAYOUT §5.3）。 */
export function Money({ value, fallback, suffix, className }: MoneyProps) {
  const text = formatUsd(value, fallback === undefined ? {} : { fallback });
  return (
    <span className={cn("tabular-nums", className)}>
      {text}
      {suffix && text !== (fallback ?? "—") ? suffix : ""}
    </span>
  );
}
