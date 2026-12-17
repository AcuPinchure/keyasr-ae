import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * DESIGN-SYSTEM §8.8 的狀態色票 + LAYOUT §6 的 API status 對應表。
 *
 * 字面的 rgba 背景值是「no colour outside tokens」的唯一例外 —
 * Tailwind 無法對非 channel 型的 token 取 10% 透明度，平台自己也是這樣寫。
 */
const STATUS = {
  done: {
    tint: "bg-[rgba(59,160,92,0.1)]  text-state-success",
    dot: "bg-[rgba(59,160,92,1)]",
  },
  running: {
    tint: "bg-[rgba(74,111,196,0.1)] text-accent-primary",
    dot: "bg-[rgba(74,111,196,1)]",
  },
  pending: {
    tint: "bg-[rgba(250,173,20,0.1)] text-state-warning",
    dot: "bg-[rgba(250,173,20,1)]",
  },
  failed: {
    tint: "bg-[rgba(216,73,75,0.1)]  text-state-error",
    dot: "bg-[rgba(216,73,75,1)]",
  },
  unknown: {
    tint: "bg-[rgba(117,120,122,0.1)] text-text-secondary",
    dot: "bg-[rgba(117,120,122,1)]",
  },
} as const;

export type StatusTone = keyof typeof STATUS;

/** LAYOUT §6：七個 API status 剛好落在五種色票上，不需要新增顏色。 */
const JOB_STATUS_TONE: Record<string, StatusTone> = {
  awaiting_upload: "running",
  queued: "pending",
  processing: "running",
  succeeded: "done",
  failed: "failed",
  canceled: "unknown",
  rejected_quota: "failed",
};

/** 未知的 status → 灰 pill，不崩潰（LAYOUT §6）。 */
export function toneForJobStatus(status: string | null | undefined): StatusTone {
  if (!status) return "unknown";
  return JOB_STATUS_TONE[status] ?? "unknown";
}

export interface StatusPillProps {
  /** 直接指定色調，或（較常見）用 `jobStatus` 讓元件自己對應。 */
  status?: StatusTone;
  /** API 的 job status 字串；未知值退成 unknown 並原樣顯示。 */
  jobStatus?: string | null;
  /** 顯示文字；省略時由 jobStatus 查 i18n（查不到就顯示原字串）。 */
  label?: string;
  /** 表格欄位裡固定寬度，避免狀態每 3 秒變一次讓整欄左右跳動。 */
  fixedWidth?: boolean;
  className?: string;
  "data-testid"?: string;
}

export function StatusPill({
  status,
  jobStatus,
  label,
  fixedWidth = false,
  className,
  ...rest
}: StatusPillProps) {
  const { t, i18n } = useTranslation();

  const tone: StatusTone = status ?? toneForJobStatus(jobStatus);
  const s = STATUS[tone] ?? STATUS.unknown;

  let text = label;
  if (text === undefined) {
    if (jobStatus) {
      const key = `status.${jobStatus}`;
      text = i18n.exists(key) ? t(key) : jobStatus;
    } else {
      text = "";
    }
  }

  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-1 rounded-full text-xs font-medium",
        fixedWidth && "w-[75px] justify-center",
        s.tint,
        className,
      )}
      {...rest}
    >
      <div className={cn("w-1 h-1 mr-1 rounded-full shrink-0", s.dot)} />
      {text}
    </span>
  );
}

export { STATUS as STATUS_TONES };
