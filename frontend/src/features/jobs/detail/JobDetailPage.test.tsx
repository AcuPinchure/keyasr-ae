import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import * as jobsApi from "@/lib/api/jobs";
import type { Job } from "@/lib/api/jobs";
import * as transcriptsApi from "@/lib/api/transcripts";
import type { Transcript } from "@/lib/api/transcripts";
import i18n from "@/lib/i18n";

import { JobDetailPage } from "./JobDetailPage";

vi.mock("@/lib/api/jobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/jobs")>();
  return {
    ...actual,
    get: vi.fn(),
    update: vi.fn(),
    retry: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    abortUpload: vi.fn(),
  };
});

vi.mock("@/lib/api/transcripts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/transcripts")>();
  return {
    ...actual,
    get: vi.fn(),
    bulkSegments: vi.fn(),
    patchSegment: vi.fn(),
    patchSpeaker: vi.fn(),
  };
});

vi.mock("@/lib/api/export", () => ({
  download: vi.fn(),
  downloadAndSave: vi.fn().mockResolvedValue("transcript.md"),
}));

const JOB_ID = "job-1";

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: JOB_ID,
    title: "九月部門會議",
    status: "succeeded",
    progress_pct: 100,
    progress_stage: null,
    owner: { id: "u-1", username: "alice", display_name: "Alice Chen" },
    original_filename: "部門會議.mp4",
    mime_type: "video/mp4",
    size_bytes: 734003200,
    duration_ms: 4521000,
    language_hint: "zh-TW",
    dictionary_groups: [],
    detected_language: "zh-TW",
    model: "mai-transcribe-2",
    estimated_cost_usd: "2.280000",
    actual_cost_usd: "2.280000",
    speaker_count: 2,
    segment_count: 2,
    media_available: false,
    can_retry: false,
    error: null,
    upload: null,
    queued_at: "2026-09-17T07:10:33.000Z",
    started_at: "2026-09-17T07:10:35.000Z",
    finished_at: "2026-09-17T07:18:02.000Z",
    created_at: "2026-09-17T07:04:12.000Z",
    updated_at: "2026-09-17T07:18:02.000Z",
    ...overrides,
  };
}

const TRANSCRIPT: Transcript = {
  job_id: JOB_ID,
  status: "succeeded",
  detected_language: "zh-TW",
  duration_ms: 4521000,
  speakers: [
    { id: "sp-0", label: "SPEAKER_00", display_name: "王經理", seq: 0 },
    { id: "sp-1", label: "SPEAKER_01", display_name: null, seq: 1 },
  ],
  segments: [
    {
      id: 1,
      seq: 0,
      start_ms: 3120,
      end_ms: 8940,
      speaker_id: "sp-0",
      text: "今天想跟大家聊一下第三季的進度。",
      confidence: 0.94,
      edited_at: null,
    },
    {
      id: 2,
      seq: 1,
      start_ms: 12010,
      end_ms: 17800,
      speaker_id: "sp-1",
      text: "好的，我先報告目前的完成度。",
      confidence: 0.91,
      edited_at: null,
    },
  ],
  total_segments: 2,
  limit: 500,
  offset: 0,
};

function renderDetail() {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[`/jobs/${JOB_ID}`]}>
            <Routes>
              <Route path="/jobs/:id" element={<JobDetailPage />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

describe("<JobDetailPage>", () => {
  beforeEach(() => {
    vi.mocked(transcriptsApi.get).mockResolvedValue(TRANSCRIPT);
    vi.mocked(transcriptsApi.bulkSegments).mockResolvedValue({
      updated: 1,
      segments: [],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("側欄顯示詞彙群組：名稱、未記錄群組、不使用詞彙表", async () => {
    vi.mocked(jobsApi.get).mockResolvedValue(
      makeJob({
        dictionary_groups: [
          { id: "g1", name: "人名" },
          { id: "g2", name: "產品" },
        ],
        phrases: ["a", "b", "c"],
      }),
    );
    const first = renderDetail();
    expect(await screen.findByText("人名、產品（3 個詞）")).toBeInTheDocument();
    first.unmount();

    vi.mocked(jobsApi.get).mockResolvedValue(
      makeJob({ dictionary_groups: [], phrases: ["a", "b", "c"] }),
    );
    const second = renderDetail();
    expect(await screen.findByText("3 個詞（未記錄群組）")).toBeInTheDocument();
    second.unmount();

    vi.mocked(jobsApi.get).mockResolvedValue(makeJob({ dictionary_groups: [], phrases: [] }));
    renderDetail();
    expect(await screen.findByText("不使用詞彙表")).toBeInTheDocument();
  });

  it("processing：畫出環形進度，未知的 stage 原樣顯示", async () => {
    vi.mocked(jobsApi.get).mockResolvedValue(
      makeJob({
        status: "processing",
        progress_pct: 62,
        progress_stage: "sharpening_vowels",
        actual_cost_usd: null,
        finished_at: null,
      }),
    );

    renderDetail();

    expect(await screen.findByTestId("job-progress")).toBeInTheDocument();
    expect(screen.getByText("62%")).toBeInTheDocument();
    // 未知 stage 不查表、不崩潰，原樣顯示（LAYOUT §5.5.2）
    expect(screen.getByText(/sharpening_vowels/)).toBeInTheDocument();
    expect(screen.queryByTestId("transcript-list")).not.toBeInTheDocument();
  });

  it("failed：can_retry 為 true 才出現重新轉檔", async () => {
    vi.mocked(jobsApi.get).mockResolvedValue(
      makeJob({
        status: "failed",
        actual_cost_usd: null,
        media_available: true,
        can_retry: true,
        error: { code: "upstream_error", message: "上游服務回應逾時" },
      }),
    );

    const view = renderDetail();

    expect(await screen.findByTestId("job-error")).toBeInTheDocument();
    expect(screen.getByTestId("job-retry")).toBeInTheDocument();
    expect(screen.getByText(/upstream_error/)).toBeInTheDocument();

    view.unmount();

    vi.mocked(jobsApi.get).mockResolvedValue(
      makeJob({
        status: "failed",
        actual_cost_usd: null,
        media_available: false,
        can_retry: false,
        error: { code: "unreadable_media", message: "媒體檔無法解碼" },
      }),
    );

    renderDetail();

    expect(await screen.findByTestId("job-error")).toBeInTheDocument();
    expect(screen.queryByTestId("job-retry")).not.toBeInTheDocument();
    expect(screen.getByText("原始檔案已清除，無法重試。請重新上傳。")).toBeInTheDocument();
  });

  describe("OpenRouter key 相關的失敗原因", () => {
    function failedWith(code: string, overrides: Partial<Job> = {}) {
      vi.mocked(jobsApi.get).mockResolvedValue(
        makeJob({
          status: "failed",
          actual_cost_usd: null,
          media_available: true,
          can_retry: true,
          error: { code, message: `{"error":{"message":"raw upstream ${code}"}}` },
          ...overrides,
        }),
      );
      renderDetail();
    }

    it.each([
      ["openrouter_key_missing", "尚未設定 OpenRouter key"],
      ["openrouter_key_invalid", "key 無效或已被撤銷，請到設定頁更換"],
    ])("%s：前往設定連結，不連到 OpenRouter", async (code, sentence) => {
      failedWith(code);

      expect(await screen.findByTestId("job-error")).toBeInTheDocument();
      expect(screen.getByTestId("job-error-friendly")).toHaveTextContent(sentence);
      expect(screen.getByTestId("job-error-detail")).toHaveTextContent(
        `raw upstream ${code}`,
      );
      expect(screen.getByTestId("job-error-settings-link")).toHaveAttribute(
        "href",
        "/settings?tab=openrouter",
      );
      expect(screen.getByTestId("job-error-settings-link")).toHaveTextContent("前往設定");
      expect(screen.queryByTestId("job-error-openrouter-link")).not.toBeInTheDocument();
    });

    it.each([
      [
        "insufficient_credits",
        "OpenRouter 帳戶餘額不足，儲值後按重試",
        "https://openrouter.ai/settings/credits",
      ],
      [
        "key_limit_exceeded",
        "這把 key 的額度上限已用完，到 OpenRouter 調高上限後按重試",
        "https://openrouter.ai/settings/keys",
      ],
    ])("%s：重試按鈕加 OpenRouter 連結", async (code, sentence, url) => {
      failedWith(code);

      expect(await screen.findByTestId("job-error")).toBeInTheDocument();
      expect(screen.getByTestId("job-error-friendly")).toHaveTextContent(sentence);
      expect(screen.getByTestId("job-retry")).toBeInTheDocument();
      expect(screen.getByTestId("job-error-openrouter-link")).toHaveAttribute(
        "href",
        url,
      );
      expect(screen.queryByTestId("job-error-settings-link")).not.toBeInTheDocument();
    });
  });

  it("succeeded：畫出逐字稿，編輯後閒置 2 秒批次送出", async () => {
    vi.mocked(jobsApi.get).mockResolvedValue(makeJob());

    renderDetail();

    expect(await screen.findByTestId("transcript-list")).toBeInTheDocument();
    expect(await screen.findAllByTestId("transcript-segment")).toHaveLength(2);
    expect(screen.getByTestId("transcript-sidebar")).toBeInTheDocument();
    expect(screen.getAllByTestId("speaker-item")).toHaveLength(2);
    expect(screen.getByTestId("export-button")).toHaveTextContent("匯出 Markdown");
    // 時間戳唯讀、不是連結（這頁沒有播放器）
    expect(screen.getByText("00:00:03").closest("a")).toBeNull();

    const [firstText] = screen.getAllByTestId("segment-text");
    expect(firstText).toHaveTextContent("今天想跟大家聊一下第三季的進度。");

    vi.useFakeTimers();

    fireEvent.click(firstText);
    const textarea = screen.getByRole("textbox");
    fireEvent.change(textarea, { target: { value: "今天想聊第三季的進度與風險。" } });
    fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true });

    // 還沒到閒置門檻 → 不送
    expect(transcriptsApi.bulkSegments).not.toHaveBeenCalled();
    expect(screen.getByText("尚有未儲存的編輯")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(2100);
    });

    expect(transcriptsApi.bulkSegments).toHaveBeenCalledTimes(1);
    expect(transcriptsApi.bulkSegments).toHaveBeenCalledWith(JOB_ID, [
      { id: 1, text: "今天想聊第三季的進度與風險。" },
    ]);
  });
});
