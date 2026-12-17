import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { api } from "@/lib/api";
import { ApiError, isApiError } from "@/lib/api/client";
import type { Job, TranscribeStyle } from "@/lib/api/jobs";
import { message } from "@/lib/message";

import { sha256Hex } from "./checksum";
import { readDurationMs } from "./mediaMetadata";
import {
  CHUNK_RETRY_DELAYS_MS,
  MAX_CONCURRENT_CHUNKS,
  MAX_UPLOAD_BYTES,
  estimateUsd,
  resolveMimeType,
} from "./uploadConstants";

/**
 * 分塊上傳引擎（LAYOUT §5.4、API.md §5）。
 *
 * 一個檔案的流程：`POST /jobs` → 依 `chunk_size` 切塊 →
 * 最多 3 條連線併發 `PUT /jobs/{id}/chunks/{index}`（單塊失敗重試 3 次，指數退避）→
 * 算整檔 SHA-256 → `POST /jobs/{id}/complete`。
 *
 * 檔案之間是**循序**處理的，所以「同時最多 3 條連線」在整個佇列上都成立。
 */

export type UploadItemStatus =
  | "pending"
  | "uploading"
  | "completing"
  | "done"
  | "failed";

export interface UploadItem {
  /** 本機 id，與 job id 無關（job 要送出後才有）。 */
  id: string;
  file: File | null;
  name: string;
  sizeBytes: number;
  mimeType: string;
  durationMs: number | null;
  estimateUsd: number | null;
  status: UploadItemStatus;
  uploadedBytes: number;
  /** 0–1。 */
  progress: number;
  jobId: string | null;
  error: string | null;
  errorCode: string | null;
  /** 續傳：檔案要由使用者重新選一次（瀏覽器不會幫我們記住 File）。 */
  needsFile: boolean;
  resume: { chunkSize: number; chunkCount: number; receivedChunks: number[] } | null;
}

export type RejectReason = "unsupported" | "too_large";
export interface RejectedFile {
  name: string;
  reason: RejectReason;
}

export interface UseUploaderOptions {
  concurrency?: number;
  retryDelaysMs?: number[];
  /** `GET /pricing` 的單價（USD／音訊分鐘）；載入前為 null，預估顯示「—」。 */
  usdPerMinute?: number | null;
  /** `POST /jobs` 回 422 dictionary_group_not_found：呼叫端據此重抓詞彙表。 */
  onDictionaryGroupMissing?: () => void;
  /** `POST /jobs` 回 409 openrouter_key_missing：呼叫端據此重抓登入者資訊。 */
  onKeyMissing?: () => void;
}

export type StartResult = { ok: number; failed: number };

/** 這些錯誤只在該列就地顯示，不另外跳 toast（LAYOUT §5.4）。 */
const INLINE_ERROR_CODES = new Set([
  "file_too_large",
  "unsupported_media_type",
  "http_413",
  "http_415",
]);

function newId(): string {
  const uuid = globalThis.crypto?.randomUUID?.();
  return uuid ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "AbortError" || error.code === DOMException.ABORT_ERR)
  );
}

/** 網路層與伺服器端的暫時性錯誤才重試；4xx（額度、格式、狀態衝突）重試也沒用。 */
export function isRetryableError(error: unknown): boolean {
  if (isAbortError(error)) return false;
  if (isApiError(error)) {
    return error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
  }
  return error instanceof Error;
}

/** 還沒收到的分塊索引（續傳時只補這些，API.md §5.2）。 */
export function missingChunkIndices(
  chunkCount: number,
  received: readonly number[],
): number[] {
  const have = new Set(received);
  const missing: number[] = [];
  for (let i = 0; i < chunkCount; i += 1) if (!have.has(i)) missing.push(i);
  return missing;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** 固定數量的 worker 依序取用工作，任一工作丟錯就停止派新工作。 */
export async function runWithPool(
  tasks: ReadonlyArray<() => Promise<void>>,
  limit: number,
): Promise<void> {
  let cursor = 0;
  let firstError: unknown = null;

  const worker = async () => {
    while (cursor < tasks.length && firstError === null) {
      const index = cursor;
      cursor += 1;
      try {
        await tasks[index]();
      } catch (error) {
        if (firstError === null) firstError = error;
      }
    }
  };

  const workerCount = Math.max(1, Math.min(limit, tasks.length));
  const running: Promise<void>[] = [];
  for (let i = 0; i < workerCount; i += 1) running.push(worker());
  await Promise.all(running);

  if (firstError !== null) throw firstError;
}

export interface Uploader {
  items: UploadItem[];
  isUploading: boolean;
  /** 佇列的預估總花費（USD，粗估）。時長未知的檔案不計入；單價尚未載入時為 null。 */
  totalEstimateUsd: number | null;
  /** `null` = 尚未選擇；`[]` = 不使用詞彙表。 */
  groupIds: string[] | null;
  setGroupIds: (value: string[] | null) => void;
  /** 還有列要建立 job 但尚未選擇詞彙群組。 */
  needsGroupChoice: boolean;
  languageHint: string | null;
  setLanguageHint: (value: string | null) => void;
  transcribeStyle: TranscribeStyle;
  setTranscribeStyle: (value: TranscribeStyle) => void;
  addFiles: (files: ArrayLike<File>) => RejectedFile[];
  addResumeJob: (job: Job) => void;
  attachFile: (itemId: string, file: File) => "ok" | "size_mismatch";
  removeItem: (itemId: string) => void;
  retryItem: (itemId: string) => Promise<void>;
  start: () => Promise<StartResult>;
}

export function useUploader(options: UseUploaderOptions = {}): Uploader {
  const concurrency = options.concurrency ?? MAX_CONCURRENT_CHUNKS;
  const retryDelays = options.retryDelaysMs ?? CHUNK_RETRY_DELAYS_MS;

  const [items, setItems] = useState<UploadItem[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [languageHint, setLanguageHint] = useState<string | null>(null);
  const [transcribeStyle, setTranscribeStyle] = useState<TranscribeStyle>("verbatim");
  const [groupIds, setGroupIdsState] = useState<string[] | null>(null);

  /** items 的真實來源 — 非同步的上傳流程要能同步讀到最新值。 */
  const itemsRef = useRef<UploadItem[]>([]);
  const languageRef = useRef<string | null>(null);
  const styleRef = useRef<TranscribeStyle>("verbatim");
  const groupIdsRef = useRef<string[] | null>(null);
  const optionsRef = useRef(options);
  const runningRef = useRef(false);
  const controllersRef = useRef(new Map<string, AbortController>());

  languageRef.current = languageHint;
  styleRef.current = transcribeStyle;
  groupIdsRef.current = groupIds;
  optionsRef.current = options;
  const usdPerMinute = options.usdPerMinute ?? null;

  const setGroupIds = useCallback((value: string[] | null) => {
    groupIdsRef.current = value;
    setGroupIdsState(value);
  }, []);

  const commit = useCallback((next: UploadItem[]) => {
    itemsRef.current = next;
    setItems(next);
  }, []);

  const patch = useCallback(
    (id: string, changes: Partial<UploadItem>) => {
      commit(
        itemsRef.current.map((item) =>
          item.id === id ? { ...item, ...changes } : item,
        ),
      );
    },
    [commit],
  );

  const find = useCallback(
    (id: string) => itemsRef.current.find((item) => item.id === id) ?? null,
    [],
  );

  // 上傳中離開頁面要先問一聲（LAYOUT §5.4）
  useEffect(() => {
    if (!isUploading) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isUploading]);

  // 卸載時中止所有在飛的分塊
  useEffect(
    () => () => {
      for (const controller of controllersRef.current.values()) controller.abort();
      controllersRef.current.clear();
    },
    [],
  );

  const addFiles = useCallback(
    (files: ArrayLike<File>): RejectedFile[] => {
      const rejected: RejectedFile[] = [];
      const accepted: UploadItem[] = [];

      for (const file of Array.from(files)) {
        const mimeType = resolveMimeType(file);
        if (!mimeType) {
          rejected.push({ name: file.name, reason: "unsupported" });
          continue;
        }
        if (file.size > MAX_UPLOAD_BYTES) {
          rejected.push({ name: file.name, reason: "too_large" });
          continue;
        }
        accepted.push({
          id: newId(),
          file,
          name: file.name,
          sizeBytes: file.size,
          mimeType,
          durationMs: null,
          estimateUsd: null,
          status: "pending",
          uploadedBytes: 0,
          progress: 0,
          jobId: null,
          error: null,
          errorCode: null,
          needsFile: false,
          resume: null,
        });
      }

      if (accepted.length > 0) commit([...itemsRef.current, ...accepted]);

      // 時長是非同步讀出來的（loadedmetadata），先上畫面再補
      for (const item of accepted) {
        void readDurationMs(item.file as File).then((durationMs) => {
          if (!find(item.id)) return;
          patch(item.id, { durationMs });
        });
      }

      return rejected;
    },
    [commit, find, patch],
  );

  /** `?resume=<jobId>`：把既有的 job 放進佇列，等使用者重新選同一個檔案。 */
  const addResumeJob = useCallback(
    (job: Job) => {
      if (itemsRef.current.some((item) => item.jobId === job.id)) return;
      commit([
        ...itemsRef.current,
        {
          id: newId(),
          file: null,
          name: job.original_filename,
          sizeBytes: job.size_bytes,
          mimeType: job.mime_type,
          durationMs: job.duration_ms,
          estimateUsd: null,
          status: "pending",
          uploadedBytes: job.upload?.received_bytes ?? 0,
          progress:
            job.upload && job.size_bytes > 0
              ? Math.min(1, (job.upload.received_bytes ?? 0) / job.size_bytes)
              : 0,
          jobId: job.id,
          error: null,
          errorCode: null,
          needsFile: true,
          resume: job.upload
            ? {
                chunkSize: job.upload.chunk_size,
                chunkCount: job.upload.chunk_count,
                receivedChunks: job.upload.received_chunks,
              }
            : null,
        },
      ]);
    },
    [commit],
  );

  /** 續傳時重新選檔：大小必須一致，否則不是同一個檔案。 */
  const attachFile = useCallback(
    (itemId: string, file: File): "ok" | "size_mismatch" => {
      const item = find(itemId);
      if (!item) return "size_mismatch";
      if (file.size !== item.sizeBytes) return "size_mismatch";
      patch(itemId, { file, needsFile: false, error: null, errorCode: null });
      return "ok";
    },
    [find, patch],
  );

  const removeItem = useCallback(
    (itemId: string) => {
      const item = find(itemId);
      commit(itemsRef.current.filter((entry) => entry.id !== itemId));

      const controller = controllersRef.current.get(itemId);
      if (controller) {
        controller.abort();
        controllersRef.current.delete(itemId);
      }
      // 已經建了 job 但還沒完成 → 中止上傳，讓後端刪掉暫存檔（API.md §5.4）
      if (item?.jobId && item.status !== "done") {
        void api.jobs.abortUpload(item.jobId).catch(() => {
          /* 已經是終態或已被清掉：忽略 */
        });
      }
    },
    [commit, find],
  );

  const handleFailure = useCallback((itemId: string, error: unknown) => {
    const code = isApiError(error) ? error.code : null;
    const text =
      isApiError(error) || error instanceof Error
        ? (error as Error).message
        : String(error);

    patch(itemId, { status: "failed", error: text, errorCode: code });

    // 402 額度不足：列標紅之外還要跳一則明確的 toast（LAYOUT §5.4）
    if (!code || !INLINE_ERROR_CODES.has(code)) message.fromError(error);

    // 詞彙群組已不存在：選擇作廢，使用者要重選；失敗的列維持可重試
    if (code === "dictionary_group_not_found") {
      groupIdsRef.current = null;
      setGroupIdsState(null);
      optionsRef.current.onDictionaryGroupMissing?.();
    } else if (code === "openrouter_key_missing") {
      optionsRef.current.onKeyMissing?.();
    }
  }, [patch]);

  const uploadChunkWithRetry = useCallback(
    async (run: () => Promise<unknown>) => {
      for (let attempt = 0; ; attempt += 1) {
        try {
          await run();
          return;
        } catch (error) {
          if (attempt >= retryDelays.length || !isRetryableError(error)) throw error;
          await sleep(retryDelays[attempt]);
        }
      }
    },
    [retryDelays],
  );

  const uploadOne = useCallback(
    async (
      itemId: string,
      batchGroupIds: string[] | null,
    ): Promise<"ok" | "failed" | "skipped" | "halt"> => {
      const item = find(itemId);
      if (!item) return "skipped";
      if (item.status === "done") return "skipped";
      if (!item.file) {
        patch(itemId, { needsFile: true });
        return "failed";
      }

      const file = item.file;
      const controller = new AbortController();
      controllersRef.current.set(itemId, controller);
      patch(itemId, { status: "uploading", error: null, errorCode: null });

      try {
        let jobId = item.jobId;
        let chunkSize: number;
        let chunkCount: number;
        let received: number[];

        if (jobId) {
          // 已經有 job（續傳，或上一輪失敗後重試）→ 重新問一次還缺哪些塊，
          // 只補缺的（API.md §5.2）。絕不重建 job，否則額度會被重複佔用。
          const existing = await api.jobs.get(jobId);
          if (existing.status !== "awaiting_upload" || !existing.upload) {
            throw new ApiError({
              status: 409,
              code: "upload_closed",
              message: "這筆工作的上傳已結束。",
            });
          }
          chunkSize = existing.upload.chunk_size;
          chunkCount = existing.upload.chunk_count;
          received = existing.upload.received_chunks;
        } else {
          // 沒有選擇就絕不送出（不能退化成「不使用詞彙表」）
          if (batchGroupIds === null) {
            patch(itemId, { status: "pending" });
            return "skipped";
          }
          const created = await api.jobs.create({
            dictionary_group_ids: batchGroupIds,
            original_filename: item.name,
            mime_type: item.mimeType,
            size_bytes: item.sizeBytes,
            language_hint: languageRef.current,
            transcribe_style: styleRef.current,
          });
          jobId = created.job.id;
          chunkSize = created.upload.chunk_size;
          chunkCount = created.upload.chunk_count;
          received = created.upload.received_chunks ?? [];
          patch(itemId, { jobId });
        }

        const missing = missingChunkIndices(chunkCount, received);
        const alreadyBytes = Math.min(
          item.sizeBytes,
          (chunkCount - missing.length) * chunkSize,
        );
        const sentByIndex = new Map<number, number>();

        const report = () => {
          let sent = alreadyBytes;
          for (const value of sentByIndex.values()) sent += value;
          const uploaded = Math.min(item.sizeBytes, sent);
          patch(itemId, {
            uploadedBytes: uploaded,
            progress: item.sizeBytes > 0 ? uploaded / item.sizeBytes : 0,
          });
        };

        const tasks = missing.map((index) => async () => {
          const start = index * chunkSize;
          const end = Math.min(start + chunkSize, item.sizeBytes);
          await uploadChunkWithRetry(async () => {
            await api.jobs.uploadChunk(
              jobId as string,
              index,
              file.slice(start, end),
              {
                signal: controller.signal,
                onProgress: (loaded) => {
                  sentByIndex.set(index, Math.min(loaded, end - start));
                  report();
                },
              },
            );
          });
          sentByIndex.set(index, end - start);
          report();
        });

        await runWithPool(tasks, concurrency);

        patch(itemId, { status: "completing" });
        const checksum = await sha256Hex(file);
        await api.jobs.completeUpload(
          jobId as string,
          checksum ? { checksum_sha256: checksum } : {},
        );

        patch(itemId, {
          status: "done",
          progress: 1,
          uploadedBytes: item.sizeBytes,
          error: null,
          errorCode: null,
        });
        return "ok";
      } catch (error) {
        // 使用者按了 ✕：該列已經被移除，不算失敗
        if (isAbortError(error) || !find(itemId)) return "skipped";
        handleFailure(itemId, error);
        // 群組不存在／沒有 key：後面的檔案送出去也只會同樣失敗（或用錯群組），整批停下
        const code = isApiError(error) ? error.code : null;
        if (code === "dictionary_group_not_found" || code === "openrouter_key_missing") {
          return "halt";
        }
        return "failed";
      } finally {
        controllersRef.current.delete(itemId);
      }
    },
    [concurrency, find, handleFailure, patch, uploadChunkWithRetry],
  );

  const runQueue = useCallback(
    async (ids: string[], batchGroupIds: string[] | null): Promise<StartResult> => {
      if (runningRef.current) return { ok: 0, failed: 0 };
      runningRef.current = true;
      setIsUploading(true);

      let ok = 0;
      let failed = 0;
      try {
        // 循序處理檔案：分塊的 3 條連線因此是整個佇列的上限
        for (const id of ids) {
          const result = await uploadOne(id, batchGroupIds);
          if (result === "ok") ok += 1;
          else if (result === "failed") failed += 1;
          else if (result === "halt") {
            failed += 1;
            break; // 其餘尚未開始的列維持 pending
          }
        }
      } finally {
        runningRef.current = false;
        setIsUploading(false);
      }
      return { ok, failed };
    },
    [uploadOne],
  );

  /** 還要呼叫 `jobs.create` 的列（續傳列已有 job，不需要選擇）。 */
  const needsGroupChoice = useCallback(
    (ids: string[]) =>
      groupIdsRef.current === null &&
      ids.some((id) => {
        const item = find(id);
        return item !== null && item.status !== "done" && item.jobId === null;
      }),
    [find],
  );

  const start = useCallback(async (): Promise<StartResult> => {
    const ids = itemsRef.current
      .filter((item) => item.status !== "done")
      .map((item) => item.id);
    if (needsGroupChoice(ids)) return { ok: 0, failed: 0 };
    return runQueue(ids, groupIdsRef.current);
  }, [needsGroupChoice, runQueue]);

  const retryItem = useCallback(
    async (itemId: string) => {
      if (needsGroupChoice([itemId])) return;
      patch(itemId, { status: "pending", error: null, errorCode: null });
      await runQueue([itemId], groupIdsRef.current);
    },
    [needsGroupChoice, patch, runQueue],
  );

  // 單價晚於時長載入也要能補算，所以預估每次由 durationMs 推導
  const pricedItems = useMemo(
    () =>
      items.map((item) => ({
        ...item,
        estimateUsd: estimateUsd(item.durationMs, usdPerMinute),
      })),
    [items, usdPerMinute],
  );

  const needsChoice =
    groupIds === null &&
    items.some((item) => item.status !== "done" && item.jobId === null);

  const totalEstimateUsd =
    usdPerMinute === null
      ? null
      : pricedItems.reduce(
          (sum, item) => sum + (item.status === "done" ? 0 : (item.estimateUsd ?? 0)),
          0,
        );

  return {
    items: pricedItems,
    groupIds,
    setGroupIds,
    needsGroupChoice: needsChoice,
    isUploading,
    totalEstimateUsd,
    languageHint,
    setLanguageHint,
    transcribeStyle,
    setTranscribeStyle,
    addFiles,
    addResumeJob,
    attachFile,
    removeItem,
    retryItem,
    start,
  };
}
