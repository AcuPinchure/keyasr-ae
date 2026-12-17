import { cn } from "@/lib/utils";

const SIZES = {
  small: "w-4 h-4",
  default: "w-6 h-6",
  large: "w-8 h-8",
} as const;

export interface SpinnerProps {
  size?: keyof typeof SIZES;
  className?: string;
  label?: string;
}

/** DESIGN-SYSTEM §8.11 的 ring spinner（不是 lucide 圖示）。 */
export function Spinner({ size = "default", className, label }: SpinnerProps) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cn(
        "rounded-full border-muted-foreground border-2 border-t-transparent animate-spin",
        SIZES[size],
        className,
      )}
    >
      {label ? <span className="sr-only">{label}</span> : null}
    </div>
  );
}

/** 區塊層級的遮罩 + spinner（分頁或篩選切換時疊在舊資料上）。 */
export function BlockingOverlay({ label }: { label?: string }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center bg-text-primary/30">
      <Spinner label={label} />
    </div>
  );
}
