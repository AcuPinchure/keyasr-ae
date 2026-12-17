import { z } from "zod";

import { http, putBinary, type QueryParams, type UploadOptions } from "./client";
import {
  isoDateSchema,
  pageSchema,
  usdSchema,
  userRefSchema,
  type Order,
  type Page,
  type PageQuery,
} from "./schemas";

/** API.md §5（上傳）與 §6（job）。 */

// --- status ----------------------------------------------------------------

/** DB.md §3 的狀態機在前端的投影（LAYOUT §6）。 */
export const JOB_STATUSES = [
  "awaiting_upload",
  "queued",
  "processing",
  "succeeded",
  "failed",
  "canceled",
  "rejected_quota",
] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];

/**
 * 未知的 status 不能讓前端崩潰（LAYOUT §6）— schema 因此收任意字串，
 * 呈現層再決定 fallback。
 */
export const jobStatusSchema = z.string();

/** 終態：不再輪詢。 */
export const TERMINAL_STATUSES = [
  "succeeded",
  "failed",
  "canceled",
  "rejected_quota",
] as const;

export function isTerminalStatus(status: string): boolean {
  return (TERMINAL_STATUSES as readonly string[]).includes(status);
}

/** API.md §6.2 的 error.code。 */
export const JOB_ERROR_CODES = [
  "upstream_error",
  "unreadable_media",
  "worker_lost",
  "internal_error",
  "openrouter_key_missing",
  "openrouter_key_invalid",
  "insufficient_credits",
  "key_limit_exceeded",
] as const;
export type JobErrorCode = (typeof JOB_ERROR_CODES)[number];

// --- schemas ---------------------------------------------------------------

export const jobErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
});
export type JobError = z.infer<typeof jobErrorSchema>;

/** 只在 status = awaiting_upload 時出現。 */
export const uploadStateSchema = z.object({
  chunk_size: z.number(),
  chunk_count: z.number(),
  received_chunks: z.array(z.number()),
  received_bytes: z.number().optional(),
  expires_at: isoDateSchema,
});
export type UploadState = z.infer<typeof uploadStateSchema>;

export const jobSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: jobStatusSchema,
  progress_pct: z.number().nullable(),
  progress_stage: z.string().nullable(),

  owner: userRefSchema,

  original_filename: z.string(),
  mime_type: z.string(),
  size_bytes: z.number(),
  duration_ms: z.number().nullable(),
  language_hint: z.string().nullable(),
  detected_language: z.string().nullable(),
  /** 建立當下啟用的詞彙快照（keyword biasing）。 */
  phrases: z.array(z.string()).optional(),
  /** 建立當下選用的詞彙群組快照（依名稱排序）；舊工作可能是空陣列。 */
  dictionary_groups: z.array(z.object({ id: z.string(), name: z.string() })),
  transcribe_style: z.enum(["verbatim", "clean"]).optional(),

  model: z.string().nullable(),
  estimated_cost_usd: usdSchema.nullable(),
  actual_cost_usd: usdSchema.nullable(),

  speaker_count: z.number().nullable(),
  segment_count: z.number().nullable(),

  media_available: z.boolean(),
  can_retry: z.boolean(),
  error: jobErrorSchema.nullable(),

  upload: uploadStateSchema.nullable(),

  queued_at: isoDateSchema.nullable(),
  started_at: isoDateSchema.nullable(),
  finished_at: isoDateSchema.nullable(),
  created_at: isoDateSchema,
  updated_at: isoDateSchema,
});
export type Job = z.infer<typeof jobSchema>;

export const jobPageSchema = pageSchema(jobSchema);

/** `GET /jobs/status` 的精簡投影（API.md §6.3）。 */
export const jobStatusItemSchema = z.object({
  id: z.string(),
  status: jobStatusSchema,
  progress_pct: z.number().nullable(),
  progress_stage: z.string().nullable(),
  updated_at: isoDateSchema,
});
export type JobStatusItem = z.infer<typeof jobStatusItemSchema>;

export const jobStatusResponseSchema = z.object({
  items: z.array(jobStatusItemSchema),
});
export type JobStatusResponse = z.infer<typeof jobStatusResponseSchema>;

/** `POST /jobs` 的回應（API.md §5.1）。 */
export const createJobResponseSchema = z.object({
  job: jobSchema,
  upload: uploadStateSchema,
});
export type CreateJobResponse = z.infer<typeof createJobResponseSchema>;

export const chunkAckSchema = z.object({
  received_chunks: z.number(),
  chunk_count: z.number(),
  received_bytes: z.number(),
  size_bytes: z.number(),
});
export type ChunkAck = z.infer<typeof chunkAckSchema>;

export const createJobRequestSchema = z.object({
  original_filename: z.string().min(1),
  mime_type: z.string().min(1),
  size_bytes: z.number().int().positive(),
  /** 省略時後端取 original_filename 去副檔名。 */
  title: z.string().optional(),
  /** null / 省略 = 交給模型自動偵測。 */
  language_hint: z.string().nullable().optional(),
  /** verbatim = 照實逐字（預設）；clean = 移除贅字。 */
  transcribe_style: z.enum(["verbatim", "clean"]).optional(),
  /** 必填；`[]` = 不使用詞彙表。 */
  dictionary_group_ids: z.array(z.string()),
});
export type CreateJobRequest = z.infer<typeof createJobRequestSchema>;
export type TranscribeStyle = NonNullable<CreateJobRequest["transcribe_style"]>;

export const completeUploadRequestSchema = z.object({
  /** 選填但強烈建議（API.md §5.3）。 */
  checksum_sha256: z.string().optional(),
});
export type CompleteUploadRequest = z.infer<typeof completeUploadRequestSchema>;

export const updateJobRequestSchema = z.object({
  title: z.string().min(1),
});
export type UpdateJobRequest = z.infer<typeof updateJobRequestSchema>;

export const jobSortSchema = z.enum([
  "created_at",
  "title",
  "duration_ms",
  "actual_cost_usd",
]);
export type JobSort = z.infer<typeof jobSortSchema>;

export interface ListJobsQuery extends PageQuery {
  /** 可傳陣列表示聯集（API.md §6.1）。 */
  status?: string | string[];
  /** 最少 2 個字元，否則後端回 422（API.md §1.2）。 */
  q?: string;
  sort?: JobSort;
  order?: Order;
}

/** `GET /jobs/status` 一次最多 100 個 id（API.md §6.3）。 */
export const MAX_STATUS_IDS = 100;

// --- calls -----------------------------------------------------------------

/** `POST /jobs`（API.md §5.1）— 建立 job，回分塊參數。 */
export async function create(body: CreateJobRequest): Promise<CreateJobResponse> {
  return createJobResponseSchema.parse(await http.post<unknown>("/jobs", body));
}

/**
 * `PUT /jobs/{id}/chunks/{index}`（API.md §5.2）— 冪等，可亂序、可併發。
 * 進度來自 XMLHttpRequest.upload.onprogress。
 */
export async function uploadChunk(
  jobId: string,
  index: number,
  chunk: Blob,
  options: UploadOptions = {},
): Promise<ChunkAck> {
  const data = await putBinary<unknown>(
    `/jobs/${jobId}/chunks/${index}`,
    chunk,
    options,
  );
  return chunkAckSchema.parse(data);
}

/** `POST /jobs/{id}/complete`（API.md §5.3）— 校驗 → probe → 額度 → 入佇列。 */
export async function completeUpload(
  jobId: string,
  body: CompleteUploadRequest = {},
): Promise<Job> {
  return jobSchema.parse(await http.post<unknown>(`/jobs/${jobId}/complete`, body));
}

/** `DELETE /jobs/{id}/upload`（API.md §5.4）— 中止上傳，job 轉 canceled。 */
export async function abortUpload(jobId: string): Promise<void> {
  await http.delete<void>(`/jobs/${jobId}/upload`);
}

/** `GET /jobs`（API.md §6.1）。 */
export async function list(
  query: ListJobsQuery = {},
  options: { signal?: AbortSignal } = {},
): Promise<Page<Job>> {
  const data = await http.get<unknown>("/jobs", {
    query: query as QueryParams,
    signal: options.signal,
  });
  return jobPageSchema.parse(data);
}

/** `GET /jobs/{id}`（API.md §6.2）。 */
export async function get(
  jobId: string,
  options: { signal?: AbortSignal } = {},
): Promise<Job> {
  return jobSchema.parse(await http.get<unknown>(`/jobs/${jobId}`, options));
}

/**
 * `GET /jobs/status?ids=…`（API.md §6.3）— 輪詢專用。
 * 查無或已軟刪除的 id 靜默略過，回傳的陣列可能比 ids 短。
 */
export async function status(
  ids: string[],
  options: { signal?: AbortSignal } = {},
): Promise<JobStatusItem[]> {
  if (ids.length === 0) return [];
  const data = await http.get<unknown>("/jobs/status", {
    query: { ids: ids.slice(0, MAX_STATUS_IDS).join(",") },
    signal: options.signal,
  });
  return jobStatusResponseSchema.parse(data).items;
}

/** `PATCH /jobs/{id}`（API.md §6.4）— 目前只開放 title。 */
export async function update(jobId: string, body: UpdateJobRequest): Promise<Job> {
  return jobSchema.parse(await http.patch<unknown>(`/jobs/${jobId}`, body));
}

/** `POST /jobs/{id}/retry`（API.md §6.5）。 */
export async function retry(jobId: string): Promise<Job> {
  return jobSchema.parse(await http.post<unknown>(`/jobs/${jobId}/retry`));
}

/** `POST /jobs/{id}/cancel`（API.md §6.6）— processing 的 job 回 202，不等 worker。 */
export async function cancel(jobId: string): Promise<void> {
  await http.post<void>(`/jobs/${jobId}/cancel`);
}

/** `DELETE /jobs/{id}`（API.md §6.7）— 軟刪除，額度累計仍然計入。 */
export async function remove(jobId: string): Promise<void> {
  await http.delete<void>(`/jobs/${jobId}`);
}
