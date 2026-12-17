import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, MoreHorizontal, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import { StatusPill } from "@/components/shared/StatusPill";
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import * as jobsApi from "@/lib/api/jobs";
import type { Job } from "@/lib/api/jobs";
import { queryKeys } from "@/lib/api/queryKeys";
import { message } from "@/lib/message";

export interface JobDetailHeaderProps {
  job: Job;
  /** 右側動作（依狀態不同）。 */
  children?: ReactNode;
  /** 動作左邊的細微指示（儲存狀態）。 */
  indicator?: ReactNode;
  /** 是否顯示 `⋯` 選單（重新命名 / 刪除）。 */
  showMenu?: boolean;
}

/**
 * 結果頁共用標頭（LAYOUT §5.5）：‹ 返回 ・ 標題（可就地編輯）・ 狀態 pill ・ 動作。
 */
export function JobDetailHeader({
  job,
  children,
  indicator,
  showMenu = true,
}: JobDetailHeaderProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(job.title);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!editing) setTitle(job.title);
  }, [editing, job.title]);

  useEffect(() => {
    if (editing) inputRef.current?.focus();
  }, [editing]);

  const rename = useMutation({
    mutationFn: (next: string) => jobsApi.update(job.id, { title: next }),
    onSuccess: (updated) => {
      queryClient.setQueryData(queryKeys.jobs.detail(job.id), updated);
      void queryClient.invalidateQueries({ queryKey: queryKeys.jobs.all });
      message.success(t("jobs.renamed"));
      setEditing(false);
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

  const commitTitle = () => {
    const next = title.trim();
    if (!next || next === job.title) {
      setEditing(false);
      return;
    }
    rename.mutate(next);
  };

  return (
    <header className="flex flex-wrap items-center gap-3 border-b-0.5 border-border-button px-5 py-4">
      <Button
        variant="ghost"
        onClick={() => void navigate("/")}
        className="px-2"
        aria-label={t("common.back")}
      >
        <ChevronLeft className="size-4" />
        {t("common.back")}
      </Button>

      {editing ? (
        <Input
          ref={inputRef}
          value={title}
          aria-label={t("common.rename")}
          className="h-8 w-[min(420px,60vw)]"
          disabled={rename.isPending}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={commitTitle}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commitTitle();
            }
            if (event.key === "Escape") {
              event.preventDefault();
              setTitle(job.title);
              setEditing(false);
            }
          }}
        />
      ) : (
        <>
          <h2 className="min-w-0 max-w-[50vw] truncate">{job.title}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("common.rename")}
            onClick={() => setEditing(true)}
          >
            <Pencil className="size-3.5" />
          </Button>
        </>
      )}

      <StatusPill jobStatus={job.status} />

      <span className="flex-1" />

      {indicator}

      {showMenu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" size="icon" aria-label={t("common.more")}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => setEditing(true)}>
              <Pencil className="size-4" />
              {t("common.rename")}
            </DropdownMenuItem>
            <DropdownMenuItem destructive onSelect={() => setConfirmDelete(true)}>
              {t("common.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}

      {children}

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
    </header>
  );
}
