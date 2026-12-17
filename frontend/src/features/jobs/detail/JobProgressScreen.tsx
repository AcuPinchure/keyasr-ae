import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import * as jobsApi from "@/lib/api/jobs";
import type { Job } from "@/lib/api/jobs";
import { queryKeys } from "@/lib/api/queryKeys";
import { formatBytes, formatDuration, formatRelative, formatUsd } from "@/lib/format";
import { stageLabel } from "@/lib/labels";
import { message } from "@/lib/message";
import { cn } from "@/lib/utils";

import { JobDetailHeader } from "./JobDetailHeader";

const RING_SIZE = 148;
const RING_RADIUS = 64;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

/** 進行中狀態（LAYOUT §5.5.2）：環形進度 + 階段 + 已進行時間 + 額度。 */
export function JobProgressScreen({ job }: { job: Job }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const isUploading = job.status === "awaiting_upload";
  const isQueued = job.status === "queued";

  const uploadedBytes =
    job.upload?.received_bytes ??
    (job.upload ? job.upload.received_chunks.length * job.upload.chunk_size : 0);

  const pct = isUploading
    ? job.size_bytes > 0
      ? Math.min(100, Math.round((uploadedBytes / job.size_bytes) * 100))
      : 0
    : Math.max(0, Math.min(100, job.progress_pct ?? 0));

  const elapsed = useElapsed(job.started_at ?? job.queued_at ?? job.created_at);

  const cancel = useMutation({
    mutationFn: () =>
      isUploading ? jobsApi.abortUpload(job.id) : jobsApi.cancel(job.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
      message.success(t("jobs.canceled"));
    },
    onError: (error) => message.fromError(error),
  });

  const stage = stageLabel(job.progress_stage);
  const showRawStage = Boolean(job.progress_stage) && stage !== job.progress_stage;

  const metaLine = [
    `${t("detail.infoSource")} ${job.original_filename}`,
    formatDuration(job.duration_ms),
    formatBytes(job.size_bytes),
    job.owner.display_name ?? job.owner.username ?? "",
    formatRelative(job.created_at),
  ]
    .filter(Boolean)
    .join(" ・ ");

  return (
    <article data-testid="job-detail" className="flex size-full min-h-0 flex-col">
      <JobDetailHeader job={job} showMenu={false}>
        <Button
          variant="danger-hover"
          onClick={() => cancel.mutate()}
          loading={cancel.isPending}
        >
          {isUploading ? t("detail.cancelUpload") : t("detail.cancelJob")}
        </Button>
      </JobDetailHeader>

      <div className="min-h-0 flex-1 overflow-auto scrollbar-auto bg-bg-title px-5 pb-10 pt-3">
        <div className="mx-auto mt-14 max-w-[560px] rounded-2xl border-0.5 border-border-button bg-bg-base px-8 py-10 text-center">
          <div
            data-testid="job-progress"
            className="relative mx-auto"
            style={{ width: RING_SIZE, height: RING_SIZE }}
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={isQueued ? undefined : pct}
          >
            <svg
              width={RING_SIZE}
              height={RING_SIZE}
              viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
              className={cn("text-accent-primary", isQueued && "animate-spin")}
            >
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={10}
                className="stroke-border-button"
              />
              <circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                fill="none"
                strokeWidth={10}
                strokeLinecap="round"
                stroke="currentColor"
                strokeDasharray={RING_CIRCUMFERENCE}
                strokeDashoffset={
                  isQueued
                    ? RING_CIRCUMFERENCE * 0.75
                    : RING_CIRCUMFERENCE * (1 - pct / 100)
                }
                transform={`rotate(-90 ${RING_SIZE / 2} ${RING_SIZE / 2})`}
              />
            </svg>
            {isQueued ? null : (
              <div className="absolute inset-0 flex items-center justify-center text-3xl font-semibold tabular-nums">
                {pct}%
              </div>
            )}
          </div>

          <p className="mt-5 text-sm">
            {isQueued
              ? t("status.queued")
              : isUploading
                ? t("status.awaiting_upload")
                : (stage ?? t("status.processing"))}
            {showRawStage ? (
              <span className="text-text-secondary">（{job.progress_stage}）</span>
            ) : null}
          </p>

          <p className="mt-1.5 text-sm tabular-nums text-text-secondary">
            {t("detail.progressElapsed", { elapsed })}
          </p>

          <p className="mt-4 text-sm text-text-secondary">
            {t("detail.progressCost", {
              estimate: formatUsd(job.estimated_cost_usd),
            })}
          </p>

          <p className="mt-6 border-t-0.5 border-border-button pt-4 text-xs text-text-secondary">
            {metaLine}
          </p>
        </div>

        <p className="mx-auto mt-3.5 max-w-[560px] text-center text-xs text-text-secondary">
          {t("detail.mediaTransientNote")}
        </p>
      </div>
    </article>
  );
}

/** 每秒跳一次的「已進行」計時。 */
function useElapsed(since: string | null): string {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  if (!since) return formatDuration(0);
  const started = Date.parse(since);
  if (Number.isNaN(started)) return formatDuration(0);
  return formatDuration(Math.max(0, now - started));
}
