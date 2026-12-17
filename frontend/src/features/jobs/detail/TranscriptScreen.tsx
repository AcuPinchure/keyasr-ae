import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { InfiniteData } from "@tanstack/react-query";
import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import * as exportApi from "@/lib/api/export";
import type { Job } from "@/lib/api/jobs";
import { queryKeys } from "@/lib/api/queryKeys";
import * as transcriptsApi from "@/lib/api/transcripts";
import type { Segment, Transcript } from "@/lib/api/transcripts";
import { message } from "@/lib/message";

import { JobDetailHeader } from "./JobDetailHeader";
import { TranscriptList, VIRTUALIZE_THRESHOLD } from "./TranscriptList";
import { TranscriptSidebar } from "./TranscriptSidebar";
import { useSegmentDrafts } from "./useSegmentDrafts";

const PAGE_SIZE = transcriptsApi.DEFAULT_TRANSCRIPT_LIMIT;

/** 完成狀態（LAYOUT §5.5.1）：寬主欄 + 窄側欄，沒有播放器。 */
export function TranscriptScreen({ job }: { job: Job }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");

  const queryKey = queryKeys.transcripts.detail(job.id, { limit: PAGE_SIZE });

  const transcript = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam, signal }) =>
      transcriptsApi.get(job.id, { limit: PAGE_SIZE, offset: pageParam }, { signal }),
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const loaded = last.offset + last.segments.length;
      return loaded < last.total_segments && last.segments.length > 0
        ? loaded
        : undefined;
    },
  });

  const pages = useMemo(() => transcript.data?.pages ?? [], [transcript.data]);
  const segments = useMemo(() => pages.flatMap((page) => page.segments), [pages]);
  const speakers = pages[0]?.speakers ?? [];
  const totalSegments = pages[0]?.total_segments ?? segments.length;

  /** 送出成功後把後端回來的 segment 寫回 cache（edited_at / edited_by 才會出現）。 */
  const applyUpdated = useCallback(
    (updated: Segment[]) => {
      if (updated.length === 0) return;
      const byId = new Map(updated.map((segment) => [segment.id, segment]));
      queryClient.setQueryData<InfiniteData<Transcript, number>>(queryKey, (old) => {
        if (!old) return old;
        return {
          ...old,
          pages: old.pages.map((page) => ({
            ...page,
            segments: page.segments.map((segment) => byId.get(segment.id) ?? segment),
          })),
        };
      });
    },
    // queryKey 是由 job.id 決定的穩定陣列
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [job.id, queryClient],
  );

  const drafts = useSegmentDrafts({ jobId: job.id, onSaved: applyUpdated });

  const exportMutation = useMutation({
    mutationFn: () =>
      exportApi.downloadAndSave(job.id, { fallbackFilename: `${job.title}.md` }),
    onSuccess: () => message.success(t("detail.exported")),
    onError: (error) => message.fromError(error),
  });

  const filtered = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return segments;
    return segments.filter((segment) => {
      const draft = drafts.drafts[segment.id];
      return (draft?.text ?? segment.text).toLowerCase().includes(needle);
    });
  }, [drafts.drafts, search, segments]);

  const segmentCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const segment of segments) {
      const draft = drafts.drafts[segment.id];
      const speakerId =
        draft && "speaker_id" in draft ? draft.speaker_id : segment.speaker_id;
      if (!speakerId) continue;
      counts.set(speakerId, (counts.get(speakerId) ?? 0) + 1);
    }
    return counts;
  }, [drafts.drafts, segments]);

  return (
    <article data-testid="job-detail" className="flex size-full min-h-0 flex-col">
      <JobDetailHeader job={job} indicator={<SaveIndicator drafts={drafts} />}>
        <Button
          data-testid="export-button"
          onClick={() => exportMutation.mutate()}
          loading={exportMutation.isPending}
        >
          <Download className="size-4" />
          {t("detail.export")}
        </Button>
      </JobDetailHeader>

      <div className="flex min-h-0 flex-1 flex-col-reverse lg:flex-row lg:items-stretch">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-3 border-b-0.5 border-border-button px-5 py-3">
            <SearchInput
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("detail.searchPlaceholder")}
              wrapperClassName="max-w-[320px]"
              aria-label={t("detail.searchPlaceholder")}
            />
            <span className="flex-1" />
            <span className="text-xs tabular-nums text-text-secondary">
              {t("detail.segmentCount", {
                count: search.trim() ? filtered.length : totalSegments,
              })}
            </span>
          </div>

          <TranscriptList
            segments={filtered}
            speakers={speakers}
            drafts={drafts.drafts}
            search={search}
            virtualize={totalSegments > VIRTUALIZE_THRESHOLD}
            hasMore={Boolean(transcript.hasNextPage)}
            isLoadingMore={transcript.isFetchingNextPage}
            loadedCount={segments.length}
            totalCount={totalSegments}
            onLoadMore={() => {
              if (transcript.hasNextPage && !transcript.isFetchingNextPage) {
                void transcript.fetchNextPage();
              }
            }}
            onChangeText={drafts.setText}
            onChangeSpeaker={drafts.setSpeaker}
          />
        </section>

        <TranscriptSidebar
          job={job}
          speakers={speakers}
          segmentCounts={segmentCounts}
          detectedLanguage={pages[0]?.detected_language ?? job.detected_language}
        />
      </div>
    </article>
  );
}

/** header 上的「儲存中…／已儲存／未儲存的變更」細微指示（LAYOUT §5.5.1）。 */
function SaveIndicator({
  drafts,
}: {
  drafts: ReturnType<typeof useSegmentDrafts>;
}) {
  const { t } = useTranslation();

  if (drafts.saveState === "error") {
    return (
      <span className="flex items-center gap-2 text-xs text-state-error">
        {t("detail.saveFailed")}
        <Button variant="outline" size="sm" onClick={() => drafts.flush()}>
          {t("common.retry")}
        </Button>
      </span>
    );
  }

  if (drafts.saveState === "saving") {
    return <span className="text-xs text-text-secondary">{t("common.saving")}</span>;
  }

  if (drafts.dirtyCount > 0) {
    return (
      <span className="text-xs text-state-warning">{t("detail.unsavedChanges")}</span>
    );
  }

  if (drafts.saveState === "saved") {
    return <span className="text-xs text-text-secondary">{t("common.saved")}</span>;
  }

  return null;
}
