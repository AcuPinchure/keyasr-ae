import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { TriangleAlert } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import * as jobsApi from "@/lib/api/jobs";
import type { Job } from "@/lib/api/jobs";
import { queryKeys } from "@/lib/api/queryKeys";
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatRelative,
} from "@/lib/format";
import { jobStatusLabel } from "@/lib/labels";
import { message } from "@/lib/message";

import { JobDetailHeader } from "./JobDetailHeader";

/** 原始檔案的保留時間（RETRY_WINDOW_HOURS 預設 24 小時）。 */
const RETRY_WINDOW_HOURS = 24;

/** OpenRouter key 相關失敗碼：有專屬文案與行動（spec §6.5）。 */
const KEY_ERROR_CODES = [
  "openrouter_key_missing",
  "openrouter_key_invalid",
  "insufficient_credits",
  "key_limit_exceeded",
] as const;
type KeyErrorCode = (typeof KEY_ERROR_CODES)[number];

const CREDITS_URL = "https://openrouter.ai/settings/credits";
const KEYS_URL = "https://openrouter.ai/settings/keys";

function keyErrorCode(code: string | undefined): KeyErrorCode | null {
  return (KEY_ERROR_CODES as readonly string[]).includes(code ?? "")
    ? (code as KeyErrorCode)
    : null;
}

/** 失敗 / 已取消（LAYOUT §5.5.3）。共用同一張卡片版型；舊的 rejected_quota 只顯示狀態名稱。 */
export function JobErrorScreen({ job }: { job: Job }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isCanceled = job.status === "canceled";
  const keyError = keyErrorCode(job.error?.code);
  const needsKeySetting =
    keyError === "openrouter_key_missing" || keyError === "openrouter_key_invalid";

  const retry = useMutation({
    mutationFn: () => jobsApi.retry(job.id),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.jobs.detail(job.id), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
      message.success(t("jobs.retried"));
    },
    onError: (error) => message.fromError(error),
  });

  const remove = useMutation({
    mutationFn: () => jobsApi.remove(job.id),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
      message.success(t("jobs.deleted"));
      void navigate("/", { replace: true });
    },
    onError: (error) => message.fromError(error),
  });

  const title = isCanceled
    ? t("detail.canceledTitle")
    : job.status === "failed"
      ? t("detail.failedTitle")
      : // 未知狀態（含舊的 rejected_quota）：顯示狀態名稱，不崩潰（LAYOUT §6）
        jobStatusLabel(job.status);

  const retentionDeadline = job.finished_at
    ? formatDateTime(
        new Date(
          Date.parse(job.finished_at) + RETRY_WINDOW_HOURS * 3600 * 1000,
        ).toISOString(),
      )
    : null;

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
      <JobDetailHeader job={job} showMenu={false} />

      <div className="min-h-0 flex-1 overflow-auto scrollbar-auto bg-bg-title px-5 pb-10 pt-3">
        <div
          data-testid="job-error"
          className="mx-auto mt-14 max-w-[560px] rounded-2xl border-0.5 border-border-button bg-bg-base p-7"
        >
          <div className="flex gap-3">
            <TriangleAlert
              className={isCanceled ? "size-5 shrink-0 text-text-secondary" : "size-5 shrink-0 text-state-error"}
              aria-hidden
            />
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-medium">{title}</h3>

              {isCanceled ? (
                <p className="mt-2 text-sm">{t("detail.canceledBody")}</p>
              ) : null}

              {job.error && keyError ? (
                <>
                  <p className="mt-2 text-sm" data-testid="job-error-friendly">
                    {t(`detail.errors.${keyError}`)}
                  </p>
                  {job.error.message ? (
                    <p
                      className="mt-1 break-words text-xs text-text-secondary"
                      data-testid="job-error-detail"
                    >
                      {job.error.message}
                    </p>
                  ) : null}
                </>
              ) : job.error ? (
                <p className="mt-2 text-sm">
                  {job.error.message}
                  <span className="text-text-secondary">（{job.error.code}）</span>
                </p>
              ) : null}

              {job.finished_at ? (
                <p className="mt-1 text-xs text-text-secondary">
                  {formatDateTime(job.finished_at)}
                </p>
              ) : null}
            </div>
          </div>

          <div className="mt-5 flex flex-wrap items-center gap-3">
            {/* 顯示與否完全取決於 can_retry，前端不自行推導（LAYOUT §5.5.3） */}
            {job.can_retry ? (
              <Button
                data-testid="job-retry"
                onClick={() => retry.mutate()}
                loading={retry.isPending}
              >
                {t("detail.retryJob")}
              </Button>
            ) : null}

            {keyError === "insufficient_credits" || keyError === "key_limit_exceeded" ? (
              <a
                href={keyError === "insufficient_credits" ? CREDITS_URL : KEYS_URL}
                target="_blank"
                rel="noreferrer"
                className="text-sm text-accent-primary underline"
                data-testid="job-error-openrouter-link"
              >
                {keyError === "insufficient_credits"
                  ? t("detail.errors.openCredits")
                  : t("detail.errors.openKeys")}
              </a>
            ) : null}

            {needsKeySetting ? (
              <Link
                to="/settings?tab=openrouter"
                className="text-sm text-accent-primary underline"
                data-testid="job-error-settings-link"
              >
                {t("detail.errors.goToSettings")}
              </Link>
            ) : null}

            {!job.can_retry && !job.media_available && !needsKeySetting ? (
              <Button onClick={() => void navigate("/jobs/new")}>
                {t("detail.uploadAgain")}
              </Button>
            ) : null}

            <Button variant="danger-hover" onClick={() => setConfirmDelete(true)}>
              {t("common.delete")}
            </Button>
          </div>

          {job.media_available && retentionDeadline ? (
            <p className="mt-5 border-t-0.5 border-border-button pt-4 text-sm text-state-warning">
              {t("detail.mediaExpiry", { time: retentionDeadline })}
            </p>
          ) : null}

          {!job.can_retry && !job.media_available ? (
            <p className="mt-5 border-t-0.5 border-border-button pt-4 text-sm text-text-secondary">
              {t("detail.mediaCleared")}
            </p>
          ) : null}

          <p className="mt-2 text-xs text-text-secondary">{metaLine}</p>
        </div>
      </div>

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("jobs.deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("jobs.deleteConfirmBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                remove.mutate();
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  );
}
