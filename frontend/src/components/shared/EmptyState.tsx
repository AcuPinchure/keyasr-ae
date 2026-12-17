import type { ReactNode } from "react";
import { Inbox } from "lucide-react";

import { cn } from "@/lib/utils";

export interface EmptyStateProps {
  /**
   * `cta` — 從未有過資料：虛線卡 + 一顆行動鍵。
   * `filtered` — 篩選後無結果：置中圖示 + 說明 + 清除條件連結，**不放 CTA**
   *              （使用者要的是改條件，不是新建）。
   */
  variant?: "cta" | "filtered";
  title: string;
  description?: ReactNode;
  icon?: ReactNode;
  /** variant="cta" 時的主要行動鍵；variant="filtered" 時放「清除條件」連結。 */
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
}

export function EmptyState({
  variant = "cta",
  title,
  description,
  icon,
  action,
  className,
  ...rest
}: EmptyStateProps) {
  if (variant === "filtered") {
    return (
      <div
        className={cn(
          "flex w-full flex-col items-center justify-center gap-3 py-16 text-center",
          className,
        )}
        {...rest}
      >
        <span className="text-text-secondary" aria-hidden>
          {icon ?? <Inbox className="size-8 stroke-[1.5]" />}
        </span>
        <p className="text-sm text-text-secondary">{title}</p>
        {description ? (
          <p className="text-sm text-text-secondary">{description}</p>
        ) : null}
        {action}
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex w-fit flex-col items-start justify-start gap-3",
        "rounded-md border border-dashed border-border-button p-5",
        className,
      )}
      {...rest}
    >
      <div className="flex items-center gap-2 text-text-secondary">
        <span aria-hidden>{icon ?? <Inbox className="size-4" />}</span>
        <p className="text-sm">{title}</p>
      </div>
      {description ? (
        <p className="text-sm text-text-secondary">{description}</p>
      ) : null}
      {action}
    </div>
  );
}
