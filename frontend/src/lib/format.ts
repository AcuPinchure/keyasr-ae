import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import utc from "dayjs/plugin/utc";
import "dayjs/locale/zh-tw";
import "dayjs/locale/en";

dayjs.extend(relativeTime);
dayjs.extend(utc);

/** 無資料時統一顯示的破折號。 */
export const EM_DASH = "—";

// ---------------------------------------------------------------------------
// 時間
// ---------------------------------------------------------------------------

/**
 * 毫秒 → `H:MM:SS`（超過一小時仍是同一格式，不切成 `75:21`）。
 * 不足一小時仍補上小時位以維持 tabular-nums 對齊：`0:42:10`。
 */
export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return EM_DASH;
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** 毫秒 → `[HH:MM:SS]` 用的零補兩位格式（逐字稿時間戳）。 */
export function formatTimestamp(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) {
    return EM_DASH;
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds]
    .map((v) => String(v).padStart(2, "0"))
    .join(":");
}

/** ISO 字串 → 本地絕對時間 `2026-09-17 15:42`。 */
export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return EM_DASH;
  const d = dayjs(iso);
  if (!d.isValid()) return EM_DASH;
  return d.format("YYYY-MM-DD HH:mm");
}

/** ISO 字串 → 完整時間戳（hover tooltip 用）。 */
export function formatFullDateTime(iso: string | null | undefined): string {
  if (!iso) return EM_DASH;
  const d = dayjs(iso);
  if (!d.isValid()) return EM_DASH;
  return d.format("YYYY-MM-DD HH:mm:ss");
}

/**
 * 24 小時內回相對時間（「3 分鐘前」），超過則回絕對時間（LAYOUT §5.3）。
 * locale 由 `setDayjsLocale()` 切換。
 */
export function formatRelative(
  iso: string | null | undefined,
  now: Date | number = Date.now(),
): string {
  if (!iso) return EM_DASH;
  const d = dayjs(iso);
  if (!d.isValid()) return EM_DASH;

  const diffMs = dayjs(now).valueOf() - d.valueOf();
  const DAY_MS = 24 * 60 * 60 * 1000;

  if (diffMs >= 0 && diffMs < DAY_MS) return d.from(dayjs(now));
  return d.format("YYYY-MM-DD HH:mm");
}

/** 切換 dayjs 的語系（語言切換時一併呼叫，DESIGN-SYSTEM §12）。 */
export function setDayjsLocale(language: string): void {
  dayjs.locale(language === "zh-TW" ? "zh-tw" : "en");
}

// ---------------------------------------------------------------------------
// 金額
// ---------------------------------------------------------------------------

/**
 * 後端的金額字串（`"12.480000"`）→ `$12.48`。
 * 刻意不先轉 number 再格式化以外的運算 — 金額全程以字串在前端流動。
 */
export function formatUsd(
  value: string | number | null | undefined,
  options: { fallback?: string } = {},
): string {
  const fallback = options.fallback ?? EM_DASH;
  if (value === null || value === undefined || value === "") return fallback;

  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;

  const sign = n < 0 ? "-" : "";
  return `${sign}$${Math.abs(n).toFixed(2)}`;
}

/** 金額字串轉 number，僅供比較與繪製進度條使用。 */
export function usdToNumber(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

// ---------------------------------------------------------------------------
// 其他
// ---------------------------------------------------------------------------

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;

/** bytes → `700 MB`。 */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return EM_DASH;
  }
  if (bytes < 1024) return `${bytes} B`;

  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 100 ? Math.round(value) : value.toFixed(1)} ${BYTE_UNITS[unit]}`;
}

/** 由顯示名稱取兩個字的頭像縮寫。 */
export function initialsOf(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  if (!trimmed) return "?";

  // 中日韓字元取最後兩字（姓在前，名較有辨識度）
  if (/[㐀-鿿]/.test(trimmed)) return trimmed.slice(-2);

  const parts = trimmed.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}
