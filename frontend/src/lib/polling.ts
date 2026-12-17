import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";

import * as jobsApi from "./api/jobs";
import { queryKeys } from "./api/queryKeys";

/**
 * 輪詢規則集中一處（LAYOUT §8 / API.md §10）。
 *
 * - 只輪詢未完成的 job；全部完成 → `enabled: false`，請求歸零
 * - 分頁籤隱藏時暫停（`refetchIntervalInBackground: false`）
 * - 連續失敗時間隔加倍至 30 秒上限，成功一次即歸位
 * - `updated_at` 沒變就不寫 cache，避免每 3 秒重繪整張表
 */

/** 未完成的狀態 — 只有這些需要輪詢。 */
export const ACTIVE_STATUSES = [
  "awaiting_upload",
  "queued",
  "processing",
] as const;

export type ActiveStatus = (typeof ACTIVE_STATUSES)[number];

export const LIST_POLL_INTERVAL_MS = 3000;
export const DETAIL_POLL_INTERVAL_MS = 2000;
export const MAX_BACKOFF_MS = 30_000;

export function isActiveStatus(status: string): boolean {
  return (ACTIVE_STATUSES as readonly string[]).includes(status);
}

/** 從可見列中挑出未完成的 id（上限 100，API.md §6.3）。 */
export function pickActiveIds(
  jobs: ReadonlyArray<{ id: string; status: string }> | undefined | null,
): string[] {
  if (!jobs?.length) return [];
  const ids: string[] = [];
  for (const job of jobs) {
    if (isActiveStatus(job.status)) ids.push(job.id);
    if (ids.length >= jobsApi.MAX_STATUS_IDS) break;
  }
  return ids;
}

/**
 * 退避：連續失敗 n 次 → `base * 2^n`，上限 30 秒。
 * `failureCount = 0`（剛成功或還沒失敗過）回 base。
 */
export function backoffInterval(
  failureCount: number,
  baseMs: number = LIST_POLL_INTERVAL_MS,
  maxMs: number = MAX_BACKOFF_MS,
): number {
  if (failureCount <= 0) return baseMs;
  const doubled = baseMs * 2 ** failureCount;
  return Math.min(doubled, maxMs);
}

// ---------------------------------------------------------------------------
// cache 寫入：updated_at 沒變就不動
// ---------------------------------------------------------------------------

interface HasUpdatedAt {
  id: string;
  updated_at: string;
}

/**
 * 只保留 `updated_at` 真的變了的項目。回傳空陣列代表這一輪沒有任何變化，
 * 呼叫端就不需要寫 cache（LAYOUT §8）。
 */
export function pickChanged<T extends HasUpdatedAt>(
  incoming: readonly T[],
  previous: ReadonlyMap<string, string>,
): T[] {
  return incoming.filter((item) => previous.get(item.id) !== item.updated_at);
}

/** 把 `GET /jobs/status` 的結果併回既有的 jobs list cache。 */
export function applyStatusToJobsCache(
  queryClient: QueryClient,
  items: readonly jobsApi.JobStatusItem[],
): void {
  if (items.length === 0) return;
  const byId = new Map(items.map((item) => [item.id, item]));

  queryClient.setQueriesData<{ items: jobsApi.Job[] }>(
    { queryKey: queryKeys.jobs.all },
    (old) => {
      if (!old?.items?.length) return old;

      let changed = false;
      const next = old.items.map((job) => {
        const update = byId.get(job.id);
        if (!update || update.updated_at === job.updated_at) return job;
        changed = true;
        return {
          ...job,
          status: update.status,
          progress_pct: update.progress_pct,
          progress_stage: update.progress_stage,
          updated_at: update.updated_at,
        };
      });

      return changed ? { ...old, items: next } : old;
    },
  );
}

// ---------------------------------------------------------------------------
// hooks
// ---------------------------------------------------------------------------

export interface JobsStatusPollingResult {
  items: jobsApi.JobStatusItem[];
  /** 這一輪是否真的有 job 的 updated_at 改變。 */
  hasChanges: boolean;
  isPolling: boolean;
}

/**
 * 列表頁的批次輪詢（LAYOUT §8）。
 *
 * ```ts
 * const ids = pickActiveIds(data?.items);
 * useJobsStatusPolling(ids);   // 副作用：更新 jobs list cache
 * ```
 */
export function useJobsStatusPolling(ids: string[]): JobsStatusPollingResult {
  const queryClient = useQueryClient();
  const key = useMemo(() => [...ids].sort(), [ids]);
  /** id → 上一次看到的 updated_at。 */
  const seenRef = useRef<Map<string, string>>(new Map());
  const hasChangesRef = useRef(false);

  const query = useQuery({
    queryKey: queryKeys.jobs.status(key),
    queryFn: ({ signal }) => jobsApi.status(key, { signal }),
    // 沒有未完成的 job 就完全不發請求
    enabled: key.length > 0,
    refetchInterval: (q) => backoffInterval(q.state.fetchFailureCount, LIST_POLL_INTERVAL_MS),
    // 分頁籤隱藏時暫停
    refetchIntervalInBackground: false,
    // 恢復可見時立刻補查一次
    refetchOnWindowFocus: true,
    staleTime: 0,
    gcTime: 0,
  });

  const items = query.data;

  useEffect(() => {
    if (!items) return;

    const changed = pickChanged(items, seenRef.current);
    hasChangesRef.current = changed.length > 0;
    if (changed.length === 0) return;

    for (const item of changed) seenRef.current.set(item.id, item.updated_at);
    applyStatusToJobsCache(queryClient, changed);
  }, [items, queryClient]);

  // id 集合變了（換頁 / 換篩選）就把記錄重置，避免無限成長
  useEffect(() => {
    const live = new Set(key);
    for (const id of seenRef.current.keys()) {
      if (!live.has(id)) seenRef.current.delete(id);
    }
  }, [key]);

  return {
    items: items ?? [],
    hasChanges: hasChangesRef.current,
    isPolling: key.length > 0,
  };
}

export interface JobPollingOptions {
  /** 外部關閉輪詢（例如頁面切走）。 */
  enabled?: boolean;
  /** 狀態轉為終態時呼叫一次，用來 invalidate transcript。 */
  onSettled?: (job: jobsApi.Job) => void;
}

/**
 * 結果頁的單筆輪詢：2 秒間隔，`status` 進終態即停（LAYOUT §8）。
 */
export function useJobPolling(
  jobId: string | undefined,
  options: JobPollingOptions = {},
) {
  const { enabled = true, onSettled } = options;
  const settledRef = useRef(false);

  const query = useQuery({
    queryKey: jobId ? queryKeys.jobs.detail(jobId) : ["jobs", "detail", "none"],
    queryFn: ({ signal }) => jobsApi.get(jobId as string, { signal }),
    enabled: Boolean(jobId) && enabled,
    refetchInterval: (q) => {
      const status = q.state.data?.status;
      // 終態就真的停下來
      if (status && jobsApi.isTerminalStatus(status)) return false;
      return backoffInterval(q.state.fetchFailureCount, DETAIL_POLL_INTERVAL_MS);
    },
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
  });

  const job = query.data;

  useEffect(() => {
    if (!job) return;
    if (!jobsApi.isTerminalStatus(job.status)) {
      settledRef.current = false;
      return;
    }
    if (settledRef.current) return;
    settledRef.current = true;
    onSettled?.(job);
  }, [job, onSettled]);

  return query;
}
