import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useParams } from "react-router";

import { Button } from "@/components/ui/button";
import { queryKeys } from "@/lib/api/queryKeys";
import { errorMessage } from "@/lib/labels";
import { useJobPolling } from "@/lib/polling";

import { JobDetailSkeleton } from "./JobDetailSkeleton";
import { JobErrorScreen } from "./JobErrorScreen";
import { JobProgressScreen } from "./JobProgressScreen";
import { TranscriptScreen } from "./TranscriptScreen";

/**
 * 結果檢視與編輯 `/jobs/:id`（LAYOUT §5.5）。
 *
 * **這頁沒有播放器，時間戳也不可點擊** — 媒體預覽不在範圍內。
 * 三種版型依 `status` 分支（§6 的狀態對應表）：
 *   succeeded                              → 5.5.1 逐字稿
 *   awaiting_upload / queued / processing  → 5.5.2 進度（2 秒輪詢）
 *   failed / canceled / rejected_quota     → 5.5.3 錯誤卡
 */
export function JobDetailPage() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  // 進終態的當下停止輪詢，並讓 transcript 重新請求（LAYOUT §8）
  const onSettled = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.transcripts.all });
  }, [queryClient]);

  const jobQuery = useJobPolling(id, { onSettled });
  const job = jobQuery.data;

  if (jobQuery.isPending && !job) return <JobDetailSkeleton />;

  if (!job) {
    return (
      <div className="flex size-full items-center justify-center p-5">
        <div className="flex w-fit flex-col items-start gap-3 rounded-md border-0.5 border-border-button bg-bg-base p-5">
          <p className="text-sm">{t("errors.pageLoadFailed")}</p>
          <p className="text-sm text-text-secondary">
            {jobQuery.error ? errorMessage(jobQuery.error) : t("errors.generic")}
          </p>
          <Button variant="outline" onClick={() => void jobQuery.refetch()}>
            {t("common.reload")}
          </Button>
        </div>
      </div>
    );
  }

  if (job.status === "succeeded") return <TranscriptScreen job={job} />;

  if (
    job.status === "awaiting_upload" ||
    job.status === "queued" ||
    job.status === "processing"
  ) {
    return <JobProgressScreen job={job} />;
  }

  // failed / canceled / rejected_quota，以及任何未知狀態（不崩潰，LAYOUT §6）
  return <JobErrorScreen job={job} />;
}

export default JobDetailPage;
