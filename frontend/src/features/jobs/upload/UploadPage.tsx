import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router";
import { ChevronLeft, TriangleAlert } from "lucide-react";

import { PageContainer } from "@/components/shared/PageContainer";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { api, queryKeys } from "@/lib/api";
import { useAuth } from "@/features/auth/useAuth";
import { EM_DASH, formatUsd } from "@/lib/format";
import { message } from "@/lib/message";
import { cn } from "@/lib/utils";

import { GroupPicker } from "./GroupPicker";
import { LANGUAGE_OPTIONS } from "./uploadConstants";
import { UploadDropzone } from "./UploadDropzone";
import { UploadQueue } from "./UploadQueue";
import { useUploader } from "./useUploader";

/** Radix Select 不能用空字串當 value，自動偵測（null）另外給一個哨兵值。 */
const AUTO_LANGUAGE = "__auto__";

/**
 * 上傳頁 `/jobs/new`（LAYOUT §5.4）。
 *
 * 選檔後只在瀏覽器端讀時長與預估花費，按下「開始轉檔」才會有請求。
 * `?resume=<jobId>` 會把既有的 job 放進佇列，只補缺的分塊。
 */
export function UploadPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams] = useSearchParams();
  const resumeJobId = searchParams.get("resume");

  const { user, refresh } = useAuth();
  const keyConfigured = user?.openrouter_key.configured ?? false;

  const { data: pricing } = useQuery({
    queryKey: queryKeys.pricing.current(),
    queryFn: ({ signal }) => api.pricing.get({ signal }),
    staleTime: 60_000,
  });
  const usdPerMinute = pricing ? Number(pricing.usd_per_audio_minute) : null;

  // 狀態查不到（key 失效、OpenRouter 掛了）不擋送出，只是沒有額度可比
  const { data: keyStatus } = useQuery({
    queryKey: queryKeys.openrouterKey.status(),
    queryFn: ({ signal }) => api.openrouterKey.status({ signal }),
    enabled: keyConfigured,
    staleTime: 60_000,
    retry: false,
  });

  const uploader = useUploader({
    usdPerMinute: Number.isFinite(usdPerMinute) ? usdPerMinute : null,
    onDictionaryGroupMissing: () =>
      void queryClient.invalidateQueries({ queryKey: queryKeys.dictionary.all }),
    // 認證狀態在 AuthProvider 的 state，不是 query；要重抓 /auth/me 才會更新 key 狀態
    onKeyMissing: () => void refresh(),
  });
  const [rejectedMessage, setRejectedMessage] = useState<string | null>(null);
  const [resumeError, setResumeError] = useState<string | null>(null);

  // 續傳：先把 job 撈回來，使用者再重新選同一個檔案（LAYOUT §5.4）
  const { data: resumeJob, isError: resumeFailed } = useQuery({
    queryKey: queryKeys.jobs.detail(resumeJobId ?? "none"),
    queryFn: ({ signal }) => api.jobs.get(resumeJobId as string, { signal }),
    enabled: Boolean(resumeJobId),
  });

  const { addResumeJob } = uploader;
  useEffect(() => {
    if (!resumeJob) return;
    if (resumeJob.status !== "awaiting_upload" || !resumeJob.upload) {
      setResumeError(t("upload.resumeUnavailable"));
      return;
    }
    addResumeJob(resumeJob);
  }, [addResumeJob, resumeJob, t]);

  useEffect(() => {
    if (resumeFailed) setResumeError(t("upload.resumeUnavailable"));
  }, [resumeFailed, t]);

  const estimate = uploader.totalEstimateUsd;

  const hasItems = uploader.items.length > 0;
  const waitingForFile = uploader.items.some((item) => item.needsFile);
  const needsGroupChoice = uploader.needsGroupChoice;
  const canSubmit =
    keyConfigured &&
    hasItems &&
    !waitingForFile &&
    !uploader.isUploading &&
    !needsGroupChoice;

  const remainingLimit =
    keyStatus?.limit_remaining_usd != null ? Number(keyStatus.limit_remaining_usd) : null;
  const overLimit = remainingLimit !== null && estimate !== null && estimate > remainingLimit;

  const queueTitle = useMemo(
    () => t("upload.queueTitle", { count: uploader.items.length }),
    [t, uploader.items.length],
  );

  function handleFiles(files: File[]) {
    const rejected = uploader.addFiles(files);
    if (rejected.length === 0) {
      setRejectedMessage(null);
      return;
    }
    const unsupported = rejected
      .filter((r) => r.reason === "unsupported")
      .map((r) => r.name);
    const tooLarge = rejected.filter((r) => r.reason === "too_large").map((r) => r.name);

    const lines: string[] = [];
    if (unsupported.length > 0) {
      lines.push(t("upload.rejectedUnsupported", { names: unsupported.join("、") }));
    }
    if (tooLarge.length > 0) {
      lines.push(t("upload.rejectedTooLarge", { names: tooLarge.join("、") }));
    }
    setRejectedMessage(lines.join(" "));
  }

  async function handleSubmit() {
    const result = await uploader.start();

    if (result.ok > 0) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
    }
    if (result.failed > 0) {
      // 每一列各自標紅並已顯示原因，這裡只補一句總結
      message.warning(t("upload.someFailed"));
      return;
    }
    if (result.ok > 0) {
      message.success(t("upload.started"));
      navigate("/");
    }
  }

  return (
    <PageContainer data-testid="upload-page" className="pb-10">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-center gap-3 py-5">
          <Link
            to="/"
            className={cn(buttonVariants({ variant: "ghost" }), "gap-1.5")}
          >
            <ChevronLeft aria-hidden />
            {t("common.back")}
          </Link>
          <h1>{t("upload.title")}</h1>
        </div>

        {!keyConfigured ? (
          <div
            data-testid="upload-key-banner"
            className="mb-4 flex items-start gap-2 text-sm text-state-warning"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <p>
              {t("upload.keyMissingBanner")}{" "}
              <Link to="/settings?tab=openrouter" className="underline">
                {t("upload.keyMissingLink")}
              </Link>
            </p>
          </div>
        ) : null}

        <UploadDropzone onFiles={handleFiles} disabled={uploader.isUploading} />

        {rejectedMessage ? (
          <p className="mt-2 text-xs text-state-error">{rejectedMessage}</p>
        ) : null}
        {resumeError ? (
          <p className="mt-2 text-xs text-state-error">{resumeError}</p>
        ) : null}

        {hasItems ? (
          <div className="mt-7 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-medium">{queueTitle}</h2>
            <span className="text-xs text-text-secondary">
              {t("upload.connectionsNote")}
            </span>
          </div>
        ) : null}

        <UploadQueue
          items={uploader.items}
          disabled={uploader.isUploading}
          onRemove={uploader.removeItem}
          onRetry={(id) => void uploader.retryItem(id)}
          onPickFile={(id, file) => {
            const result = uploader.attachFile(id, file);
            setResumeError(result === "ok" ? null : t("upload.resumeMismatch"));
          }}
        />

        <div className="mt-7 flex items-center gap-4">
          <label className="w-14 text-sm text-text-secondary" htmlFor="upload-language">
            {t("upload.language")}
          </label>
          <Select
            value={uploader.languageHint ?? AUTO_LANGUAGE}
            onValueChange={(value) =>
              uploader.setLanguageHint(value === AUTO_LANGUAGE ? null : value)
            }
          >
            <SelectTrigger
              id="upload-language"
              data-testid="upload-language"
              className="w-[200px]"
            >
              <SelectValue placeholder={t("upload.languageAuto")} />
            </SelectTrigger>
            <SelectContent>
              {LANGUAGE_OPTIONS.map((option) => (
                <SelectItem
                  key={option.value ?? AUTO_LANGUAGE}
                  value={option.value ?? AUTO_LANGUAGE}
                >
                  {option.label ?? t("upload.languageAuto")}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="mt-5 flex items-center gap-4">
          <span className="w-14 text-sm text-text-secondary">{t("upload.style")}</span>
          <Switch
            id="upload-clean"
            data-testid="upload-clean"
            checked={uploader.transcribeStyle === "clean"}
            onCheckedChange={(checked) =>
              uploader.setTranscribeStyle(checked ? "clean" : "verbatim")
            }
          />
          <label htmlFor="upload-clean" className="text-sm">
            {t("upload.styleClean")}
          </label>
          <span className="text-xs text-text-secondary">
            {uploader.transcribeStyle === "clean"
              ? t("upload.styleCleanHint")
              : t("upload.styleVerbatimHint")}
          </span>
        </div>

        <div className="mt-5">
          <GroupPicker
            value={uploader.groupIds}
            onChange={uploader.setGroupIds}
            disabled={uploader.isUploading}
          />
        </div>

        {/* 「原始檔不保留」的警語必須醒目，放在送出鍵正上方（LAYOUT §5.4） */}
        <div className="mt-7 flex items-start gap-2 text-sm text-state-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p>{t("upload.mediaWarning")}</p>
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t-0.5 border-border-button pt-5">
          <div className="text-sm text-text-secondary" data-testid="upload-estimate">
            <SimpleTooltip content={t("upload.approxNote")}>
              <span>
                {t("upload.estimate", {
                  estimate: estimate === null ? EM_DASH : `~${formatUsd(estimate)}`,
                })}
              </span>
            </SimpleTooltip>
            {overLimit ? (
              <p className="mt-1 text-xs text-state-warning" data-testid="upload-limit-warning">
                {t("upload.limitWarning", {
                  estimate: `~${formatUsd(estimate)}`,
                  remaining: formatUsd(remainingLimit),
                })}
              </p>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            {keyConfigured && needsGroupChoice ? (
              <span className="text-xs text-text-secondary" data-testid="upload-group-hint">
                {t("upload.groupRequired")}
              </span>
            ) : null}
            <Button variant="outline" onClick={() => navigate("/")}>
              {t("common.cancel")}
            </Button>
            {/* 這個畫面唯一的 gradient primary（DESIGN-SYSTEM §15） */}
            <Button
              variant="default"
              data-testid="upload-submit"
              disabled={!canSubmit}
              loading={uploader.isUploading}
              onClick={() => void handleSubmit()}
            >
              {t("upload.submit")}
            </Button>
          </div>
        </div>
      </div>
    </PageContainer>
  );
}

export default UploadPage;
