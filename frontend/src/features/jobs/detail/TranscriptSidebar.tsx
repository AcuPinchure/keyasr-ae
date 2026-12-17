import { useEffect, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { Job } from "@/lib/api/jobs";
import { queryKeys } from "@/lib/api/queryKeys";
import * as transcriptsApi from "@/lib/api/transcripts";
import type { Speaker } from "@/lib/api/transcripts";
import { isApiError } from "@/lib/api/client";
import { formatDateTime, formatDuration, formatUsd } from "@/lib/format";
import { message } from "@/lib/message";
import { cn } from "@/lib/utils";

import { speakerColor } from "./speakerPalette";

export interface TranscriptSidebarProps {
  job: Job;
  speakers: Speaker[];
  /** speaker_id → 已載入句數。 */
  segmentCounts: Map<string, number>;
  detectedLanguage: string | null;
}

/** `detected_language` → 顯示名稱；查不到就原樣顯示（後端可能回任意 BCP-47）。 */
function useLanguageLabel(code: string | null): string {
  const { t, i18n } = useTranslation();
  if (!code) return t("common.none");
  const key = `detail.languages.${code}`;
  return i18n.exists(key) ? t(key) : code;
}

/**
 * 側欄：資訊 + 語者（LAYOUT §5.5.1）。
 * `w-[280px]`；`lg`–`xl` 縮到 `w-[240px]`；`md` 收成頂部可折疊區塊（§9）。
 */
export function TranscriptSidebar({
  job,
  speakers,
  segmentCounts,
  detectedLanguage,
}: TranscriptSidebarProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const language = useLanguageLabel(detectedLanguage);

  const phraseCount = job.phrases?.length ?? 0;
  const groupsLabel =
    job.dictionary_groups.length > 0
      ? t("detail.groupsWithCount", {
          names: job.dictionary_groups.map((group) => group.name).join("、"),
          count: phraseCount,
        })
      : phraseCount > 0
        ? t("detail.groupsUnrecorded", { count: phraseCount })
        : t("detail.groupsNone");

  const rows: Array<[string, ReactNode]> = [
    [t("detail.infoSource"), job.original_filename],
    [
      t("detail.infoDuration"),
      <span className="tabular-nums">{formatDuration(job.duration_ms)}</span>,
    ],
    [t("detail.infoLanguage"), language],
    [t("detail.infoModel"), job.model ?? t("common.none")],
    [t("detail.dictionaryGroups"), groupsLabel],
    [
      t("detail.infoCost"),
      <span className="tabular-nums">
        {formatUsd(job.actual_cost_usd ?? job.estimated_cost_usd)}
      </span>,
    ],
    [
      t("detail.infoCreated"),
      `${job.owner.display_name ?? job.owner.username ?? ""} ・ ${formatDateTime(job.created_at)}`,
    ],
  ];

  const body = (
    <>
      <h3 className="mb-2.5 text-sm font-medium">{t("detail.infoTitle")}</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-2 border-t-0.5 border-border-button pt-3 text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-text-secondary">{label}</dt>
            <dd className="m-0 min-w-0 truncate" title={typeof value === "string" ? value : undefined}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <p className="mt-4 rounded-md bg-state-warning/10 px-3 py-2.5 text-xs leading-relaxed text-state-warning">
        {t("detail.mediaDeletedNote")}
      </p>

      <h3 className="mb-2.5 mt-6 text-sm font-medium">
        {t("detail.speakersTitle", { count: speakers.length })}
      </h3>
      <ul
        data-testid="speaker-list"
        className="flex list-none flex-col gap-0.5 border-t-0.5 border-border-button pt-3"
      >
        {speakers.map((speaker) => (
          <SpeakerRow
            key={speaker.id}
            jobId={job.id}
            speaker={speaker}
            count={segmentCounts.get(speaker.id) ?? 0}
          />
        ))}
      </ul>
    </>
  );

  return (
    <aside
      data-testid="transcript-sidebar"
      className={cn(
        "w-full shrink-0 overflow-auto scrollbar-auto px-5 pb-6 pt-4",
        // md 以下：收成頂部可折疊區塊；lg 起：右側欄（§9）
        "border-b-0.5 border-border-button",
        "lg:w-[240px] lg:border-b-0 lg:border-l-0.5 lg:pb-10 2xl:w-[280px]",
      )}
    >
      <Button
        variant="ghost"
        className="w-full justify-between px-2 lg:hidden"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
      >
        {t("detail.infoTitle")}
        <ChevronDown
          className={cn("size-4 transition-transform", open && "rotate-180")}
        />
      </Button>

      <div className={cn(open ? "block pt-3" : "hidden", "lg:block lg:pt-0")}>
        {body}
      </div>
    </aside>
  );
}

interface SpeakerRowProps {
  jobId: string;
  speaker: Speaker;
  count: number;
}

function SpeakerRow({ jobId, speaker, count }: SpeakerRowProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState(speaker.display_name ?? "");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setValue(speaker.display_name ?? "");
      setError(null);
    }
  }, [open, speaker.display_name]);

  const rename = useMutation({
    mutationFn: (displayName: string | null) =>
      transcriptsApi.patchSpeaker(jobId, speaker.id, { display_name: displayName }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.transcripts.all });
      setOpen(false);
      message.success(t("common.saved"));
    },
    onError: (e: unknown) => {
      // 409 重名：就地顯示錯誤、不關閉 popover（LAYOUT §5.5.1）
      if (isApiError(e) && e.code === "duplicate_speaker_name") {
        setError(t("detail.duplicateSpeakerName"));
        return;
      }
      setError(null);
      message.fromError(e);
    },
  });

  return (
    <li
      data-testid="speaker-item"
      className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-bg-card"
    >
      <span
        aria-hidden
        className="size-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: speakerColor(speaker.seq) }}
      />
      <span className="min-w-0 flex-1 truncate">
        {speaker.display_name ?? speaker.label}
      </span>
      <span className="text-xs tabular-nums text-text-secondary">{count}</span>

      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="ghost" size="icon-xs" aria-label={t("detail.renameSpeaker")}>
            <Pencil className="size-3" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-64">
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              const next = value.trim();
              // 空字串 = 還原成顯示原始 label（API.md §7.4）
              rename.mutate(next === "" ? null : next);
            }}
          >
            <label className="text-sm text-text-secondary" htmlFor={`speaker-${speaker.id}`}>
              {t("detail.renameSpeaker")}
            </label>
            <Input
              id={`speaker-${speaker.id}`}
              value={value}
              placeholder={speaker.label}
              onChange={(event) => {
                setValue(event.target.value);
                setError(null);
              }}
            />
            {error ? <p className="text-xs text-state-error">{error}</p> : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setOpen(false)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="outline" size="sm" loading={rename.isPending}>
                {t("common.save")}
              </Button>
            </div>
          </form>
        </PopoverContent>
      </Popover>
    </li>
  );
}
