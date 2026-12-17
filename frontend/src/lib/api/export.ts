import { downloadFile, saveBlob, type DownloadedFile } from "./client";

/** API.md §8 — 匯出。 */

/** `format` 目前只接受 `md`（保留參數是為了日後的 srt / vtt）。 */
export type ExportFormat = "md";

/**
 * `GET /jobs/{id}/export?format=md`。
 * 檔名取自 `Content-Disposition` 的 RFC 5987 `filename*=UTF-8''…`。
 */
export async function download(
  jobId: string,
  options: {
    format?: ExportFormat;
    /** 後端沒帶檔名時的備援（通常用 job.title）。 */
    fallbackFilename?: string;
    signal?: AbortSignal;
  } = {},
): Promise<DownloadedFile> {
  const { format = "md", fallbackFilename = "transcript.md", signal } = options;
  return downloadFile(`/jobs/${jobId}/export`, {
    query: { format },
    fallbackFilename,
    signal,
  });
}

/** 下載並直接觸發瀏覽器另存新檔。 */
export async function downloadAndSave(
  jobId: string,
  options: Parameters<typeof download>[1] = {},
): Promise<string> {
  const { blob, filename } = await download(jobId, options);
  saveBlob(blob, filename);
  return filename;
}
