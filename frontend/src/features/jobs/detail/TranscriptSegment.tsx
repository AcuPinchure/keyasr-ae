import { memo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { SimpleTooltip } from "@/components/ui/tooltip";
import type { Segment, Speaker } from "@/lib/api/transcripts";
import { formatTimestamp, formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

import { speakerColor } from "./speakerPalette";

export interface TranscriptSegmentProps {
  segment: Segment;
  /** 疊上本地草稿後的顯示值。 */
  text: string;
  speakerId: string | null;
  speakers: Speaker[];
  /** 稿內搜尋字串，命中處以 `<mark>` 標示。 */
  search: string;
  dirty: boolean;
  onChangeText: (segmentId: number, text: string, originalText: string) => void;
  onChangeSpeaker: (
    segmentId: number,
    speakerId: string | null,
    originalSpeakerId: string | null,
  ) => void;
}

/** 以搜尋字串切段並標示命中處。純前端過濾（LAYOUT §5.5.1）。 */
export function highlight(text: string, search: string): ReactNode {
  const needle = search.trim();
  if (!needle) return text;

  const lower = text.toLowerCase();
  const target = needle.toLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let hit = lower.indexOf(target, cursor);

  if (hit === -1) return text;

  while (hit !== -1) {
    if (hit > cursor) parts.push(text.slice(cursor, hit));
    parts.push(
      <mark
        key={`${hit}-${parts.length}`}
        className="rounded-xs bg-state-warning/20 px-0.5 text-text-primary"
      >
        {text.slice(hit, hit + needle.length)}
      </mark>,
    );
    cursor = hit + needle.length;
    hit = lower.indexOf(target, cursor);
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts;
}

/**
 * 一句一個區塊（LAYOUT §5.5.1）。
 *
 * - 時間戳唯讀、`tabular-nums`、**不可點擊**（這頁沒有播放器）
 * - 語者 chip 點擊開 dropdown 切換語者
 * - 文字點擊就地編輯：Esc 取消、⌘/Ctrl+Enter 或失焦送出
 */
export const TranscriptSegment = memo(function TranscriptSegment({
  segment,
  text,
  speakerId,
  speakers,
  search,
  dirty,
  onChangeText,
  onChangeSpeaker,
}: TranscriptSegmentProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(text);
  /** Esc 取消後緊接而來的 blur 不該再送出一次。 */
  const canceledRef = useRef(false);

  const speaker = speakers.find((s) => s.id === speakerId) ?? null;
  const speakerName = speaker ? (speaker.display_name ?? speaker.label) : null;

  const startEditing = () => {
    canceledRef.current = false;
    setDraft(text);
    setEditing(true);
  };

  const commit = () => {
    if (canceledRef.current) {
      canceledRef.current = false;
      setEditing(false);
      return;
    }
    setEditing(false);
    if (draft !== text) onChangeText(segment.id, draft, segment.text);
  };

  const editedTooltip = segment.edited_at
    ? t("detail.editedBy", {
        name:
          segment.edited_by?.display_name ??
          segment.edited_by?.username ??
          t("common.none"),
        time: formatDateTime(segment.edited_at),
      })
    : null;

  return (
    <div
      data-testid="transcript-segment"
      className="rounded-md px-3 py-3.5 transition-colors hover:bg-bg-card"
    >
      <div className="flex items-center gap-2.5">
        <span className="text-xs tabular-nums text-text-secondary">
          {formatTimestamp(segment.start_ms)}
        </span>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              data-testid="segment-speaker"
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full bg-bg-card px-2 py-0.5 text-xs",
                "text-text-primary transition-colors hover:bg-border-button",
                "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
              )}
            >
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: speakerColor(speaker?.seq ?? null) }}
              />
              {speakerName ?? t("detail.noSpeaker")}
              <ChevronDown className="size-3 opacity-50" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {speakers.map((option) => (
              <DropdownMenuItem
                key={option.id}
                onSelect={() =>
                  onChangeSpeaker(segment.id, option.id, segment.speaker_id)
                }
              >
                <span
                  aria-hidden
                  className="size-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: speakerColor(option.seq) }}
                />
                {option.display_name ?? option.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => onChangeSpeaker(segment.id, null, segment.speaker_id)}
            >
              {t("detail.removeSpeaker")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>

        <span className="flex-1" />

        {dirty ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-state-warning"
            aria-label={t("detail.unsavedChanges")}
          />
        ) : null}

        {segment.edited_at ? (
          <SimpleTooltip content={editedTooltip}>
            <span className="text-text-secondary" tabIndex={0}>
              <Pencil className="size-3 opacity-40" />
              <span className="sr-only">{editedTooltip}</span>
            </span>
          </SimpleTooltip>
        ) : null}
      </div>

      {editing ? (
        <Textarea
          autoFocus
          autoSize={{ minRows: 2 }}
          value={draft}
          aria-label={t("detail.editSegment")}
          className="mt-1.5"
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              canceledRef.current = true;
              setDraft(text);
              setEditing(false);
            }
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              commit();
            }
          }}
        />
      ) : (
        <p
          data-testid="segment-text"
          role="button"
          tabIndex={0}
          className={cn(
            "mt-1.5 cursor-text text-sm leading-relaxed",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
          )}
          onClick={startEditing}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              startEditing();
            }
          }}
        >
          {highlight(text, search)}
        </p>
      )}
    </div>
  );
});
