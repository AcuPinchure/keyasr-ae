import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import {
  Download,
  MoreHorizontal,
  Pencil,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";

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
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Job } from "@/lib/api/jobs";

import type { JobActions } from "./useJobActions";

export interface JobRowMenuProps {
  job: Job;
  actions: JobActions;
  /** 目前登入者的 id，用來決定「繼續上傳」與「刪除」。 */
  currentUserId: string | null;
  isAdmin: boolean;
}

const CANCELABLE = ["awaiting_upload", "queued", "processing"];

/**
 * 列表列的 `⋯` 選單（LAYOUT §5.3）。
 * 顯示哪些項目由 `status`、`can_retry` 與擁有者身分決定，前端不自行推導 `can_retry`。
 */
export function JobRowMenu({ job, actions, currentUserId, isAdmin }: JobRowMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState(job.title);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const isMine = currentUserId !== null && job.owner.id === currentUserId;
  const canDelete = isMine || isAdmin;
  const canCancel = CANCELABLE.includes(job.status);
  const canResume = job.status === "awaiting_upload" && isMine;

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  async function submitRename() {
    const title = renameValue.trim();
    if (!title || title === job.title) {
      setRenameOpen(false);
      return;
    }
    setBusy(true);
    try {
      await actions.rename(job, title);
      setRenameOpen(false);
    } catch {
      /* 訊息已由 actions 顯示，對話框留在畫面上讓使用者再試 */
    } finally {
      setBusy(false);
    }
  }

  return (
    // 選單在可點擊的整列裡面，所有互動都要擋下冒泡，否則會連帶開啟 /jobs/:id
    <div
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("common.actions")}
            data-testid="job-row-menu"
            disabled={busy}
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="end" className="w-44">
          <DropdownMenuItem
            onSelect={() => {
              setRenameValue(job.title);
              setRenameOpen(true);
            }}
          >
            <Pencil aria-hidden />
            {t("common.rename")}
          </DropdownMenuItem>

          {job.status === "succeeded" ? (
            <DropdownMenuItem onSelect={() => void run(() => actions.exportMarkdown(job))}>
              <Download aria-hidden />
              {t("jobs.export")}
            </DropdownMenuItem>
          ) : null}

          {job.can_retry ? (
            <DropdownMenuItem onSelect={() => void run(() => actions.retry(job))}>
              <RotateCcw aria-hidden />
              {t("common.retry")}
            </DropdownMenuItem>
          ) : null}

          {canResume ? (
            <DropdownMenuItem
              onSelect={() => navigate(`/jobs/new?resume=${encodeURIComponent(job.id)}`)}
            >
              <Upload aria-hidden />
              {t("jobs.resumeUpload")}
            </DropdownMenuItem>
          ) : null}

          {canCancel ? (
            <DropdownMenuItem onSelect={() => void run(() => actions.cancel(job))}>
              <X aria-hidden />
              {t("jobs.cancelJob")}
            </DropdownMenuItem>
          ) : null}

          {canDelete ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onSelect={() => setDeleteOpen(true)}>
                <Trash2 aria-hidden />
                {t("common.delete")}
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="max-w-md" data-testid="job-rename-dialog">
          <DialogHeader>
            <DialogTitle>{t("jobs.renameTitle")}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor={`rename-${job.id}`}>{t("jobs.columns.title")}</Label>
            <Input
              id={`rename-${job.id}`}
              value={renameValue}
              autoFocus
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") void submitRename();
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenameOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button variant="accent" loading={busy} onClick={() => void submitRename()}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <AlertDialogContent data-testid="job-delete-dialog">
          <AlertDialogHeader>
            <AlertDialogTitle>{t("jobs.deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("jobs.deleteConfirmBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void run(() => actions.remove(job))}>
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
