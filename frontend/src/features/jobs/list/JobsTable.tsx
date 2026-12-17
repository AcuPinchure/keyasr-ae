import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { Duration } from "@/components/shared/Duration";
import { Money } from "@/components/shared/Money";
import { StatusPill } from "@/components/shared/StatusPill";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { Job } from "@/lib/api/jobs";
import { EM_DASH, formatFullDateTime, formatRelative } from "@/lib/format";
import { cn } from "@/lib/utils";

import { JobRowMenu } from "./JobRowMenu";
import type { JobActions } from "./useJobActions";

export interface JobsTableProps {
  jobs: Job[];
  actions: JobActions;
  currentUserId: string | null;
  isAdmin: boolean;
}

/**
 * 進行中的細進度條。
 * - `processing` → 伺服器的 `progress_pct`
 * - `awaiting_upload` → 伺服器已收到的 bytes（本機上傳中的進度在上傳頁，不在這裡）
 */
function JobProgressBar({ job }: { job: Job }) {
  let pct: number | null = null;

  if (job.status === "processing") {
    pct = job.progress_pct ?? 0;
  } else if (job.status === "awaiting_upload") {
    const received = job.upload?.received_bytes;
    if (received !== undefined && job.size_bytes > 0) {
      pct = (received / job.size_bytes) * 100;
    }
  }

  if (pct === null) return null;
  const clamped = Math.min(100, Math.max(0, pct));

  return (
    <span
      className="inline-block h-1 w-14 shrink-0 overflow-hidden rounded-full bg-bg-card"
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span
        className="block h-full rounded-full brand-gradient transition-all"
        style={{ width: `${clamped}%` }}
      />
    </span>
  );
}

function JobCost({ job }: { job: Job }) {
  const { t } = useTranslation();

  if (job.actual_cost_usd !== null) {
    return <Money value={job.actual_cost_usd} />;
  }
  if (job.estimated_cost_usd !== null) {
    // 未完成 → 顯示預估值並加註記號（LAYOUT §5.3）
    return (
      <SimpleTooltip content={t("jobs.estimatedCost")}>
        <span>
          <Money value={job.estimated_cost_usd} suffix="*" />
        </span>
      </SimpleTooltip>
    );
  }
  return <span className="tabular-nums">{EM_DASH}</span>;
}

/** LAYOUT §5.3 的表格。欄位收合順序見 §9 — 標題與狀態任何寬度都不隱藏。 */
export function JobsTable({
  jobs,
  actions,
  currentUserId,
  isAdmin,
}: JobsTableProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  return (
    <Table containerClassName="hidden sm:block">
      <TableHeader>
        <TableRow>
          <TableHead>{t("jobs.columns.title")}</TableHead>
          <TableHead>{t("jobs.columns.status")}</TableHead>
          <TableHead>{t("jobs.columns.duration")}</TableHead>
          <TableHead className="hidden lg:table-cell">
            {t("jobs.columns.speakers")}
          </TableHead>
          <TableHead className="hidden text-right lg:table-cell">
            {t("jobs.columns.cost")}
          </TableHead>
          <TableHead>{t("jobs.columns.createdAt")}</TableHead>
          <TableHead className="w-12 text-right">
            <span className="sr-only">{t("common.actions")}</span>
          </TableHead>
        </TableRow>
      </TableHeader>

      <TableBody>
        {jobs.map((job) => (
          <TableRow
            key={job.id}
            data-testid="job-row"
            tabIndex={0}
            className="cursor-pointer"
            onClick={() => navigate(`/jobs/${job.id}`)}
            onKeyDown={(e) => {
              if (e.key === "Enter") navigate(`/jobs/${job.id}`);
            }}
          >
            <TableCell>
              <div className="text-text-primary">{job.title}</div>
              <div className="mt-0.5 text-xs text-text-secondary">
                {job.original_filename}
              </div>
            </TableCell>

            <TableCell>
              <div className="flex items-center gap-2">
                <StatusPill
                  jobStatus={job.status}
                  fixedWidth
                  data-testid="job-status-pill"
                />
                <JobProgressBar job={job} />
              </div>
            </TableCell>

            <TableCell>
              <Duration ms={job.duration_ms} />
            </TableCell>

            <TableCell className="hidden lg:table-cell">
              {job.speaker_count ?? EM_DASH}
            </TableCell>

            <TableCell className="hidden text-right tabular-nums lg:table-cell">
              <JobCost job={job} />
            </TableCell>

            <TableCell className="text-text-secondary">
              <SimpleTooltip content={formatFullDateTime(job.created_at)}>
                <span>{formatRelative(job.created_at)}</span>
              </SimpleTooltip>
            </TableCell>

            <TableCell className="text-right">
              <JobRowMenu
                job={job}
                actions={actions}
                currentUserId={currentUserId}
                isAdmin={isAdmin}
              />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** `sm` 以下改為卡片式：標題 + 狀態 pill + 時長 + 時間（LAYOUT §9）。 */
export function JobsCardList({ jobs }: { jobs: Job[] }) {
  const navigate = useNavigate();

  return (
    <ul className="flex flex-col gap-2 sm:hidden">
      {jobs.map((job) => (
        <li key={job.id}>
          <button
            type="button"
            data-testid="job-card"
            className={cn(
              "flex w-full flex-col gap-2 rounded-2xl bg-bg-card p-4 text-left",
              "transition-colors hover:bg-border-button",
            )}
            onClick={() => navigate(`/jobs/${job.id}`)}
          >
            <span className="flex items-start justify-between gap-2">
              <span className="min-w-0 flex-1 truncate text-sm">{job.title}</span>
              <StatusPill jobStatus={job.status} fixedWidth data-testid="job-status-pill" />
            </span>
            <span className="flex items-center gap-3 text-xs text-text-secondary">
              <Duration ms={job.duration_ms} />
              <span>{formatRelative(job.created_at)}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
