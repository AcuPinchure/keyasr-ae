import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import * as transcriptsApi from "@/lib/api/transcripts";
import type { Segment, SegmentUpdate } from "@/lib/api/transcripts";
import { message } from "@/lib/message";

import { sendSegmentsKeepalive } from "./keepalive";

/**
 * 逐字稿編輯的批次送出（LAYOUT §5.5.1）。
 *
 * 編輯後**不逐句發請求**：把 dirty 的 segment 收集起來，於下列任一時機
 * 呼叫 `POST /jobs/{id}/segments/bulk`：
 *   1. 閒置 2 秒
 *   2. 累積達 20 筆
 *   3. 使用者按 ⌘/Ctrl+S
 *   4. 離開頁面（unmount / `pagehide` 用 keepalive 補送）
 *
 * 失敗時**保留**本地草稿並顯示 toast，讓使用者可以重試 —
 * 絕不靜默丟棄使用者打的字。
 */

export interface SegmentDraft {
  text?: string;
  /** null = 移除語者標註。 */
  speaker_id?: string | null;
}

export type SaveState = "idle" | "dirty" | "saving" | "saved" | "error";

export const IDLE_FLUSH_MS = 2000;
export const DIRTY_FLUSH_THRESHOLD = 20;

export interface UseSegmentDraftsOptions {
  jobId: string;
  /** 逐字稿尚未可編輯（job 還沒完成）時關掉整個機制。 */
  enabled?: boolean;
  /** 送出成功後回拋後端更新過的 segment，讓呼叫端寫回 query cache。 */
  onSaved?: (segments: Segment[]) => void;
}

export interface SegmentDraftsApi {
  drafts: Record<number, SegmentDraft>;
  dirtyCount: number;
  saveState: SaveState;
  setText: (segmentId: number, text: string, originalText: string) => void;
  setSpeaker: (
    segmentId: number,
    speakerId: string | null,
    originalSpeakerId: string | null,
  ) => void;
  flush: () => void;
}

function toUpdate(id: number, draft: SegmentDraft): SegmentUpdate {
  const update: SegmentUpdate = { id };
  if (draft.text !== undefined) update.text = draft.text;
  if ("speaker_id" in draft) update.speaker_id = draft.speaker_id;
  return update;
}

export function useSegmentDrafts({
  jobId,
  enabled = true,
  onSaved,
}: UseSegmentDraftsOptions): SegmentDraftsApi {
  const [drafts, setDraftsState] = useState<Record<number, SegmentDraft>>({});
  const [saveState, setSaveState] = useState<SaveState>("idle");

  /** 與 state 同步的 ref — 計時器與 unmount 需要「當下」的值，不能等 re-render。 */
  const draftsRef = useRef<Record<number, SegmentDraft>>({});
  const savingRef = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const writeDrafts = useCallback(
    (next: Record<number, SegmentDraft>) => {
      draftsRef.current = next;
      setDraftsState(next);
    },
    [],
  );

  const flush = useCallback(() => {
    if (!enabled) return;
    if (savingRef.current) return;

    const current = draftsRef.current;
    const ids = Object.keys(current).map(Number);
    if (ids.length === 0) return;

    const batch = ids.slice(0, transcriptsApi.MAX_BULK_UPDATES);
    const snapshot = batch.map((id) => [id, current[id]] as const);

    savingRef.current = true;
    setSaveState("saving");

    void transcriptsApi
      .bulkSegments(
        jobId,
        snapshot.map(([id, draft]) => toUpdate(id, draft)),
      )
      .then((res) => {
        // 只清掉「送出後沒有再被改過」的草稿（物件 identity 比對）
        const next = { ...draftsRef.current };
        for (const [id, draft] of snapshot) {
          if (next[id] === draft) delete next[id];
        }
        writeDrafts(next);
        onSavedRef.current?.(res.segments);
        setSaveState(Object.keys(next).length > 0 ? "dirty" : "saved");
      })
      .catch((error: unknown) => {
        setSaveState("error");
        message.fromError(error);
      })
      .finally(() => {
        savingRef.current = false;
      });
  }, [enabled, jobId, writeDrafts]);

  const flushRef = useRef(flush);
  flushRef.current = flush;

  const setText = useCallback(
    (segmentId: number, text: string, originalText: string) => {
      const current = draftsRef.current;
      const existing = current[segmentId];
      const sameAsServer = text === originalText;

      if (sameAsServer && (!existing || !("speaker_id" in existing))) {
        if (!existing) return;
        const next = { ...current };
        delete next[segmentId];
        writeDrafts(next);
        setSaveState(Object.keys(next).length > 0 ? "dirty" : "saved");
        return;
      }

      const draft: SegmentDraft = { ...existing };
      if (sameAsServer) delete draft.text;
      else draft.text = text;

      writeDrafts({ ...current, [segmentId]: draft });
      setSaveState("dirty");
    },
    [writeDrafts],
  );

  const setSpeaker = useCallback(
    (
      segmentId: number,
      speakerId: string | null,
      originalSpeakerId: string | null,
    ) => {
      const current = draftsRef.current;
      const existing = current[segmentId];
      const sameAsServer = speakerId === originalSpeakerId;

      if (sameAsServer && (!existing || existing.text === undefined)) {
        if (!existing) return;
        const next = { ...current };
        delete next[segmentId];
        writeDrafts(next);
        setSaveState(Object.keys(next).length > 0 ? "dirty" : "saved");
        return;
      }

      const draft: SegmentDraft = { ...existing };
      if (sameAsServer) delete draft.speaker_id;
      else draft.speaker_id = speakerId;

      writeDrafts({ ...current, [segmentId]: draft });
      setSaveState("dirty");
    },
    [writeDrafts],
  );

  const dirtyCount = useMemo(() => Object.keys(drafts).length, [drafts]);

  // 1) 閒置 2 秒 ・ 2) 累積 20 筆
  useEffect(() => {
    if (!enabled || dirtyCount === 0) return;

    if (dirtyCount >= DIRTY_FLUSH_THRESHOLD) {
      flushRef.current();
      return;
    }

    const timer = window.setTimeout(() => flushRef.current(), IDLE_FLUSH_MS);
    return () => window.clearTimeout(timer);
  }, [dirtyCount, drafts, enabled]);

  // 3) ⌘/Ctrl+S
  useEffect(() => {
    if (!enabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key !== "s" && event.key !== "S") return;
      event.preventDefault();
      flushRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);

  // 4a) 還有未儲存的變更時，離開頁面要先問過
  useEffect(() => {
    if (!enabled || dirtyCount === 0) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirtyCount, enabled]);

  // 4b) pagehide：fetch keepalive 補送（fetch 有進行中的請求也照送，後端冪等）
  useEffect(() => {
    if (!enabled) return;
    const onPageHide = () => {
      const current = draftsRef.current;
      const ids = Object.keys(current).map(Number);
      if (ids.length === 0) return;
      sendSegmentsKeepalive(
        jobId,
        ids
          .slice(0, transcriptsApi.MAX_BULK_UPDATES)
          .map((id) => toUpdate(id, current[id])),
      );
    };
    window.addEventListener("pagehide", onPageHide);
    return () => window.removeEventListener("pagehide", onPageHide);
  }, [enabled, jobId]);

  // 4c) unmount（在應用內換頁）：正常 flush
  useEffect(() => {
    return () => {
      if (Object.keys(draftsRef.current).length > 0) flushRef.current();
    };
  }, []);

  return { drafts, dirtyCount, saveState, setText, setSpeaker, flush };
}
