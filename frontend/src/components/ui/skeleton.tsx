import type { HTMLAttributes } from "react";

import { cn } from "@/lib/utils";

/** DESIGN-SYSTEM §8.11 — 佔位塊。 */
function Skeleton({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("animate-pulse rounded-md bg-bg-card", className)} {...props} />
  );
}

export { Skeleton };
