import { toast } from "sonner";

import { isApiError } from "./api/client";

/**
 * Toast helper（DESIGN-SYSTEM §8.11）。
 *
 * 固定 2500ms、固定位置 — 呼叫端不傳選項，避免平台上「根節點 top-right、
 * helper 又 top-center」那種不一致。
 */
export const TOAST_DURATION_MS = 2500;

const options = { duration: TOAST_DURATION_MS } as const;

export const message = {
  success(text: string) {
    toast.success(text, options);
  },
  error(text: string) {
    toast.error(text, options);
  },
  warning(text: string) {
    toast.warning(text, options);
  },
  info(text: string) {
    toast.info(text, options);
  },
  /**
   * 直接顯示後端回的 `error.message`（已是繁體中文，API.md §3）。
   * 只有需要改寫語氣或加上行動指引時才傳 `fallback` 覆寫。
   */
  fromError(error: unknown, fallback = "發生未預期的錯誤，請稍後再試。") {
    toast.error(describeError(error, fallback), options);
  },
} as const;

/** 把任意 throw 出來的東西轉成一句可顯示的訊息。 */
export function describeError(error: unknown, fallback: string): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
