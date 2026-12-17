import { API_BASE, getAccessToken } from "@/lib/api/client";
import type { SegmentUpdate } from "@/lib/api/transcripts";

/**
 * 離開頁面時的最後一搏（LAYOUT §5.5.1：「絕不靜默丟棄使用者打的字」）。
 *
 * `navigator.sendBeacon` 不能帶 `Authorization` 標頭，所以改用
 * `fetch(..., { keepalive: true })` — 它在 `pagehide` 之後仍會把請求送完。
 * 這是 best-effort：不做 401 → refresh 重放（那需要等待，而頁面已經要關了），
 * 真正的保證仍然是 `beforeunload` 的離開確認 + unmount 時的正常 flush。
 *
 * 放在 feature 資料夾而不是 `lib/api/client.ts`，是為了不動到共用檔案。
 */
export function sendSegmentsKeepalive(
  jobId: string,
  updates: SegmentUpdate[],
): boolean {
  if (updates.length === 0) return false;
  if (typeof fetch !== "function") return false;

  const token = getAccessToken();
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;

  try {
    void fetch(`${API_BASE}/jobs/${jobId}/segments/bulk`, {
      method: "POST",
      keepalive: true,
      headers,
      body: JSON.stringify({ updates }),
    }).catch(() => {
      /* 頁面已經在關了，錯誤無處可顯示 */
    });
    return true;
  } catch {
    return false;
  }
}
