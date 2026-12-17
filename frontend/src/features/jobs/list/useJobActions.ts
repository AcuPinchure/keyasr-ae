import { useCallback, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { api, queryKeys } from "@/lib/api";
import type { Job } from "@/lib/api/jobs";
import { message } from "@/lib/message";

/**
 * 列表列的 `⋯` 操作（LAYOUT §5.3）。
 *
 * 每個動作都：呼叫 API → toast → invalidate。
 */
export interface JobActions {
  rename: (job: Job, title: string) => Promise<void>;
  exportMarkdown: (job: Job) => Promise<void>;
  retry: (job: Job) => Promise<void>;
  cancel: (job: Job) => Promise<void>;
  remove: (job: Job) => Promise<void>;
}

export function useJobActions(): JobActions {
  const queryClient = useQueryClient();
  const { t } = useTranslation();

  const invalidate = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
  }, [queryClient]);

  const rename = useCallback(
    async (job: Job, title: string) => {
      try {
        await api.jobs.update(job.id, { title });
        message.success(t("jobs.renamed"));
        invalidate();
      } catch (error) {
        message.fromError(error);
        throw error;
      }
    },
    [invalidate, t],
  );

  const exportMarkdown = useCallback(
    async (job: Job) => {
      try {
        await api.export.downloadAndSave(job.id, {
          fallbackFilename: `${job.title}.md`,
        });
        message.success(t("jobs.exported"));
      } catch (error) {
        message.fromError(error);
      }
    },
    [t],
  );

  const retry = useCallback(
    async (job: Job) => {
      try {
        await api.jobs.retry(job.id);
        message.success(t("jobs.retried"));
        invalidate();
      } catch (error) {
        message.fromError(error);
      }
    },
    [invalidate, t],
  );

  const cancel = useCallback(
    async (job: Job) => {
      try {
        // 還在上傳的 job 走中止上傳端點（API.md §5.4），其餘走 cancel（§6.6）
        if (job.status === "awaiting_upload") await api.jobs.abortUpload(job.id);
        else await api.jobs.cancel(job.id);
        message.success(t("jobs.canceled"));
        invalidate();
      } catch (error) {
        message.fromError(error);
      }
    },
    [invalidate, t],
  );

  const remove = useCallback(
    async (job: Job) => {
      try {
        await api.jobs.remove(job.id);
        message.success(t("jobs.deleted"));
        // 軟刪除不退額度（API.md §6.7），但在途工作的 pending 會消失
        invalidate();
      } catch (error) {
        message.fromError(error);
      }
    },
    [invalidate, t],
  );

  return useMemo(
    () => ({ rename, exportMarkdown, retry, cancel, remove }),
    [rename, exportMarkdown, retry, cancel, remove],
  );
}
