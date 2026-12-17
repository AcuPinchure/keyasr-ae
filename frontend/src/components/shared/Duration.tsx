import { formatDuration } from "@/lib/format";
import { cn } from "@/lib/utils";

export interface DurationProps {
  /** 毫秒；null / undefined 顯示破折號。 */
  ms: number | null | undefined;
  className?: string;
}

/** 毫秒 → `H:MM:SS`，等寬數字（LAYOUT §5.3）。 */
export function Duration({ ms, className }: DurationProps) {
  return (
    <span className={cn("tabular-nums", className)}>{formatDuration(ms)}</span>
  );
}
