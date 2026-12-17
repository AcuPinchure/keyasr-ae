import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { FileAudio, FileVideo, RotateCcw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { EM_DASH, formatBytes, formatDuration, formatUsd } from "@/lib/format";
import { cn } from "@/lib/utils";

import { isVideoMime } from "./uploadConstants";
import type { UploadItem } from "./useUploader";

export interface UploadQueueProps {
  items: UploadItem[];
  onRemove: (itemId: string) => void;
  onRetry: (itemId: string) => void;
  /** 續傳時重新選檔。 */
  onPickFile: (itemId: string, file: File) => void;
  disabled?: boolean;
}

function progressLabel(item: UploadItem, t: (key: string) => string): string {
  switch (item.status) {
    case "done":
      return t("upload.done");
    case "failed":
      return t("upload.failed");
    case "completing":
      return t("upload.processing");
    case "uploading":
      return `${Math.round(item.progress * 100)}%`;
    default:
      return t("upload.pending");
  }
}

/** 待上傳清單（LAYOUT §5.4）。每一列：圖示、檔名、大小、時長、預估、✕ + 進度條。 */
export function UploadQueue({
  items,
  onRemove,
  onRetry,
  onPickFile,
  disabled = false,
}: UploadQueueProps) {
  const { t } = useTranslation();

  if (items.length === 0) return null;

  return (
    <div
      data-testid="upload-queue"
      className="mt-2.5 overflow-hidden rounded-2xl bg-bg-card"
    >
      {items.map((item) => (
        <UploadQueueRow
          key={item.id}
          item={item}
          label={progressLabel(item, t)}
          onRemove={() => onRemove(item.id)}
          onRetry={() => onRetry(item.id)}
          onPickFile={(file) => onPickFile(item.id, file)}
          disabled={disabled}
        />
      ))}
    </div>
  );
}

interface RowProps {
  item: UploadItem;
  label: string;
  onRemove: () => void;
  onRetry: () => void;
  onPickFile: (file: File) => void;
  disabled: boolean;
}

function UploadQueueRow({
  item,
  label,
  onRemove,
  onRetry,
  onPickFile,
  disabled,
}: RowProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  const failed = item.status === "failed";
  const Icon = isVideoMime(item.mimeType) ? FileVideo : FileAudio;

  return (
    <div
      data-testid="upload-queue-item"
      className={cn(
        "border-b-0.5 border-border-button px-4 py-3.5 last:border-0",
        failed && "bg-state-error/5",
      )}
    >
      <div className="flex flex-wrap items-center gap-3">
        <span
          className={cn(
            "inline-flex size-7 shrink-0 items-center justify-center rounded-md",
            "border-0.5 border-border-button bg-bg-base text-text-secondary",
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>

        <span className="min-w-[120px] flex-1 truncate text-sm">{item.name}</span>
        <span className="text-sm tabular-nums text-text-secondary">
          {formatBytes(item.sizeBytes)}
        </span>
        <span className="w-16 text-right text-sm tabular-nums text-text-secondary">
          {item.durationMs === null ? EM_DASH : formatDuration(item.durationMs)}
        </span>
        <span className="w-20 text-right text-sm tabular-nums">
          {item.estimateUsd === null ? EM_DASH : `~${formatUsd(item.estimateUsd)}`}
        </span>

        {failed ? (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("common.retry")}
            onClick={onRetry}
            disabled={disabled}
          >
            <RotateCcw aria-hidden />
          </Button>
        ) : null}

        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={t("upload.remove")}
          data-testid="upload-remove"
          onClick={onRemove}
        >
          <X aria-hidden />
        </Button>
      </div>

      <div className="mt-2.5 flex items-center gap-2.5">
        <span
          data-testid="upload-progress"
          className="h-1 flex-1 overflow-hidden rounded-full bg-border-button"
          role="progressbar"
          aria-valuenow={Math.round(item.progress * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <span
            className={cn(
              "block h-full rounded-full transition-all",
              failed ? "bg-state-error" : "brand-gradient",
            )}
            style={{ width: `${Math.round(item.progress * 100)}%` }}
          />
        </span>
        <span
          className={cn(
            "w-16 text-right text-xs tabular-nums",
            failed ? "text-state-error" : "text-text-secondary",
          )}
        >
          {label}
        </span>
      </div>

      {item.error ? (
        <p className="mt-2 text-xs text-state-error">{item.error}</p>
      ) : null}

      {item.needsFile ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="text-xs text-state-warning">{t("upload.resumePrompt")}</p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => inputRef.current?.click()}
            disabled={disabled}
          >
            {t("upload.resumePick")}
          </Button>
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            data-testid="upload-resume-input"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) onPickFile(file);
            }}
          />
        </div>
      ) : null}
    </div>
  );
}
