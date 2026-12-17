import { cn } from "@/lib/utils";

export interface LogoProps {
  className?: string;
}

/**
 * KEYLM wordmark。用 public/logo.png 的官方點陣稿，
 * 不再是 live text — 所以字形不受 Inter 有沒有載到影響。
 * 原圖 450×150（含透明留白），預設高 40px 時實際字標寬約 113px，
 * 跟先前的向量版視覺大小一致。
 *
 * 右側的 "AcuPinchure Edition" 是產品名稱，刻意不走 i18n。
 */
export function Logo({ className }: LogoProps) {
  return (
    <span className="inline-flex items-center gap-1">
      <img
        src="/logo.png"
        width={450}
        height={150}
        alt="KEYLM"
        decoding="async"
        className={cn("h-10 w-auto select-none", className)}
      />
      <span
        data-testid="logo-edition"
        className="whitespace-nowrap text-xs text-text-secondary"
      >
        AcuPinchure Edition
      </span>
    </span>
  );
}
