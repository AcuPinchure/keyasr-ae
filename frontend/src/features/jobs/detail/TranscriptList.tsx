import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Spinner } from "@/components/shared/Spinner";
import type { Segment, Speaker } from "@/lib/api/transcripts";

import { TranscriptSegment } from "./TranscriptSegment";
import type { SegmentDraft } from "./useSegmentDrafts";

/**
 * 逐字稿列表（LAYOUT §5.5.1）。
 *
 * 超過 500 句時啟用**視窗化**：以固定估高 + overscan 只渲染可視範圍，
 * 上下用 spacer 撐出捲軸高度。一小時錄音約 900–1200 句，全部掛上 DOM
 * 會讓每次輸入都卡住。估高只影響捲軸精度，不影響資料正確性。
 */

/** 每列的估計高度（時間戳列 + 一到兩行文字）。 */
export const ESTIMATED_ROW_HEIGHT = 96;
export const OVERSCAN_ROWS = 8;
/** 超過這個句數才視窗化（LAYOUT §5.5.1）。 */
export const VIRTUALIZE_THRESHOLD = 500;
/** 距離底部這麼近就抓下一批。 */
const LOAD_MORE_THRESHOLD_PX = 600;

export interface TranscriptListProps {
  segments: Segment[];
  speakers: Speaker[];
  drafts: Record<number, SegmentDraft>;
  search: string;
  virtualize: boolean;
  hasMore: boolean;
  isLoadingMore: boolean;
  loadedCount: number;
  totalCount: number;
  onLoadMore: () => void;
  onChangeText: (segmentId: number, text: string, originalText: string) => void;
  onChangeSpeaker: (
    segmentId: number,
    speakerId: string | null,
    originalSpeakerId: string | null,
  ) => void;
}

export function TranscriptList({
  segments,
  speakers,
  drafts,
  search,
  virtualize,
  hasMore,
  isLoadingMore,
  loadedCount,
  totalCount,
  onLoadMore,
  onChangeText,
  onChangeSpeaker,
}: TranscriptListProps) {
  const { t } = useTranslation();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState({ start: 0, end: 40 });

  const measure = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;

    if (virtualize) {
      const start = Math.max(
        0,
        Math.floor(el.scrollTop / ESTIMATED_ROW_HEIGHT) - OVERSCAN_ROWS,
      );
      const end = Math.ceil(
        (el.scrollTop + el.clientHeight) / ESTIMATED_ROW_HEIGHT + OVERSCAN_ROWS,
      );
      setRange((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    }

    if (
      hasMore &&
      !isLoadingMore &&
      el.scrollHeight - el.scrollTop - el.clientHeight < LOAD_MORE_THRESHOLD_PX
    ) {
      onLoadMore();
    }
  }, [hasMore, isLoadingMore, onLoadMore, virtualize]);

  useEffect(() => {
    measure();
  }, [measure, segments.length]);

  const start = virtualize ? Math.min(range.start, Math.max(0, segments.length - 1)) : 0;
  const end = virtualize ? Math.min(range.end, segments.length) : segments.length;
  const visible = segments.slice(start, end);

  return (
    <div
      ref={scrollRef}
      onScroll={measure}
      data-testid="transcript-list"
      className="min-h-0 flex-1 overflow-auto scrollbar-auto px-5 pb-10 pt-2"
    >
      {segments.length === 0 ? (
        <p className="py-16 text-center text-sm text-text-secondary">
          {search ? t("detail.searchNoMatch") : t("detail.emptyTranscript")}
        </p>
      ) : null}

      {virtualize && start > 0 ? (
        <div style={{ height: start * ESTIMATED_ROW_HEIGHT }} aria-hidden />
      ) : null}

      {visible.map((segment) => {
        const draft = drafts[segment.id];
        return (
          <TranscriptSegment
            key={segment.id}
            segment={segment}
            text={draft?.text ?? segment.text}
            speakerId={
              draft && "speaker_id" in draft
                ? (draft.speaker_id ?? null)
                : segment.speaker_id
            }
            speakers={speakers}
            search={search}
            dirty={Boolean(draft)}
            onChangeText={onChangeText}
            onChangeSpeaker={onChangeSpeaker}
          />
        );
      })}

      {virtualize && end < segments.length ? (
        <div
          style={{ height: (segments.length - end) * ESTIMATED_ROW_HEIGHT }}
          aria-hidden
        />
      ) : null}

      {hasMore ? (
        <div className="flex items-center gap-2 px-3 py-4 text-xs text-text-secondary">
          {isLoadingMore ? <Spinner size="small" /> : null}
          {t("detail.loadedCount", { loaded: loadedCount, total: totalCount })}
        </div>
      ) : null}
    </div>
  );
}
