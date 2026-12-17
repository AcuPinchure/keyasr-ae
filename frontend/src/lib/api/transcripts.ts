import { z } from "zod";

import { http } from "./client";
import { isoDateSchema, userRefSchema } from "./schemas";

/** API.md §7 — 逐字稿。 */

// --- schemas ---------------------------------------------------------------

export const speakerSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** null → UI 顯示 label（API.md §7.1）。 */
  display_name: z.string().nullable(),
  seq: z.number(),
});
export type Speaker = z.infer<typeof speakerSchema>;

export const segmentSchema = z.object({
  /** 唯一的 64-bit 整數 id（API.md §1）。 */
  id: z.number(),
  seq: z.number(),
  start_ms: z.number(),
  end_ms: z.number(),
  speaker_id: z.string().nullable(),
  text: z.string(),
  confidence: z.number().nullable(),
  edited_at: isoDateSchema.nullable(),
  edited_by: userRefSchema.nullable().optional(),
});
export type Segment = z.infer<typeof segmentSchema>;

export const transcriptSchema = z.object({
  job_id: z.string(),
  status: z.string(),
  detected_language: z.string().nullable(),
  duration_ms: z.number().nullable(),
  /** 每次都回完整清單，不分頁。 */
  speakers: z.array(speakerSchema),
  /** status ≠ succeeded 時為空陣列。 */
  segments: z.array(segmentSchema),
  total_segments: z.number(),
  limit: z.number(),
  offset: z.number(),
});
export type Transcript = z.infer<typeof transcriptSchema>;

export interface TranscriptQuery {
  limit?: number;
  offset?: number;
}

/** 預設一次取 500 句（LAYOUT §5.5.1）。 */
export const DEFAULT_TRANSCRIPT_LIMIT = 500;

export const patchSegmentRequestSchema = z
  .object({
    text: z.string().optional(),
    /** null = 移除語者標註。 */
    speaker_id: z.string().nullable().optional(),
  })
  .refine(
    (v) => v.text !== undefined || v.speaker_id !== undefined,
    "至少要有一個欄位",
  );
export type PatchSegmentRequest = z.infer<typeof patchSegmentRequestSchema>;

export const segmentUpdateSchema = z.object({
  id: z.number(),
  text: z.string().optional(),
  speaker_id: z.string().nullable().optional(),
});
export type SegmentUpdate = z.infer<typeof segmentUpdateSchema>;

/** 單次上限 200 筆（API.md §7.3）。 */
export const MAX_BULK_UPDATES = 200;

export const bulkSegmentsRequestSchema = z.object({
  updates: z.array(segmentUpdateSchema).max(MAX_BULK_UPDATES),
});
export type BulkSegmentsRequest = z.infer<typeof bulkSegmentsRequestSchema>;

export const bulkSegmentsResponseSchema = z.object({
  updated: z.number(),
  segments: z.array(segmentSchema),
});
export type BulkSegmentsResponse = z.infer<typeof bulkSegmentsResponseSchema>;

export const patchSpeakerRequestSchema = z.object({
  /** null = 還原成顯示原始 label。 */
  display_name: z.string().nullable(),
});
export type PatchSpeakerRequest = z.infer<typeof patchSpeakerRequestSchema>;

// --- calls -----------------------------------------------------------------

/** `GET /jobs/{id}/transcript`（API.md §7.1）。 */
export async function get(
  jobId: string,
  query: TranscriptQuery = {},
  options: { signal?: AbortSignal } = {},
): Promise<Transcript> {
  const data = await http.get<unknown>(`/jobs/${jobId}/transcript`, {
    query: {
      limit: query.limit ?? DEFAULT_TRANSCRIPT_LIMIT,
      offset: query.offset ?? 0,
    },
    signal: options.signal,
  });
  return transcriptSchema.parse(data);
}

/** `PATCH /jobs/{id}/segments/{segment_id}`（API.md §7.2）。時間戳不可改。 */
export async function patchSegment(
  jobId: string,
  segmentId: number,
  body: PatchSegmentRequest,
): Promise<Segment> {
  return segmentSchema.parse(
    await http.patch<unknown>(`/jobs/${jobId}/segments/${segmentId}`, body),
  );
}

/** `POST /jobs/{id}/segments/bulk`（API.md §7.3）— 整批同一交易，任一失敗全回滾。 */
export async function bulkSegments(
  jobId: string,
  updates: SegmentUpdate[],
): Promise<BulkSegmentsResponse> {
  return bulkSegmentsResponseSchema.parse(
    await http.post<unknown>(`/jobs/${jobId}/segments/bulk`, { updates }),
  );
}

/** `PATCH /jobs/{id}/speakers/{speaker_id}`（API.md §7.4）。 */
export async function patchSpeaker(
  jobId: string,
  speakerId: string,
  body: PatchSpeakerRequest,
): Promise<Speaker> {
  return speakerSchema.parse(
    await http.patch<unknown>(`/jobs/${jobId}/speakers/${speakerId}`, body),
  );
}
