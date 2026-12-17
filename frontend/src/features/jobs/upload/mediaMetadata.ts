import { isVideoMime } from "./uploadConstants";

/**
 * 在瀏覽器端讀出時長（LAYOUT §5.4 第 1 步）。
 *
 * 用一個離屏的 `<audio>` / `<video>` 元素等 `loadedmetadata`，
 * **此時還沒有任何請求**。讀不到就回 null，畫面顯示「—」，不擋上傳 —
 * 真正的時長由後端 `ffprobe` 在 `POST /jobs/{id}/complete` 取得（API.md §5.3）。
 */
export const METADATA_TIMEOUT_MS = 10_000;

export function readDurationMs(file: File): Promise<number | null> {
  if (typeof document === "undefined" || typeof URL?.createObjectURL !== "function") {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const element = document.createElement(isVideoMime(file.type) ? "video" : "audio");
    const url = URL.createObjectURL(file);

    const finish = (value: number | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      element.onloadedmetadata = null;
      element.onerror = null;
      element.removeAttribute("src");
      try {
        element.load();
      } catch {
        /* jsdom 沒有實作 load()，忽略 */
      }
      URL.revokeObjectURL(url);
      resolve(value);
    };

    const timer = window.setTimeout(() => finish(null), METADATA_TIMEOUT_MS);

    element.preload = "metadata";
    element.onloadedmetadata = () => {
      const seconds = element.duration;
      finish(Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null);
    };
    element.onerror = () => finish(null);
    element.src = url;
  });
}
