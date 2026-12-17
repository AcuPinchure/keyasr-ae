import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/lib/i18n";

vi.mock("@/components/ui/popover", () => import("@/test/mockPopover"));

let keyConfigured = true;
const refreshMock = vi.fn();
vi.mock("@/features/auth/useAuth", () => ({
  useAuth: () => ({
    isAuthenticated: true,
    refresh: refreshMock,
    user: { id: "u1", openrouter_key: { configured: keyConfigured, hint: null } },
  }),
}));

vi.mock("@/lib/api/jobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/jobs")>();
  return {
    ...actual,
    get: vi.fn(),
    create: vi.fn(),
    uploadChunk: vi.fn(),
    completeUpload: vi.fn(),
  };
});
vi.mock("@/lib/api/pricing", () => ({ get: vi.fn() }));
vi.mock("@/lib/api/openrouterKey", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/openrouterKey")>();
  return { ...actual, status: vi.fn() };
});
vi.mock("@/lib/api/dictionary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/dictionary")>();
  return { ...actual, listGroups: vi.fn(), listTerms: vi.fn() };
});
vi.mock("@/lib/message", () => ({
  message: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn(), fromError: vi.fn() },
  describeError: (e: unknown) => String(e),
}));
vi.mock("./mediaMetadata", () => ({ readDurationMs: vi.fn().mockResolvedValue(180_000) }));

/** jsdom 沒有 ResizeObserver，Radix 的 Checkbox / Select 會用到。 */
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

import { ApiError } from "@/lib/api/client";
import * as dictionaryApi from "@/lib/api/dictionary";
import * as jobsApi from "@/lib/api/jobs";
import type { Job } from "@/lib/api/jobs";
import * as keyApi from "@/lib/api/openrouterKey";
import * as pricingApi from "@/lib/api/pricing";
import { message } from "@/lib/message";

import { UploadPage } from "./UploadPage";

function renderPage(entry = "/jobs/new") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const invalidate = vi.spyOn(queryClient, "invalidateQueries");
  const view = render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route path="/jobs/new" element={<UploadPage />} />
              <Route path="/" element={<div>list</div>} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
  return { ...view, invalidate };
}

const ts = "2026-12-17T00:00:00.000Z";
const keyStatus = (over: Partial<keyApi.KeyStatus> = {}): keyApi.KeyStatus => ({
  label: "k",
  limit_usd: "20.000000",
  limit_remaining_usd: "12.000000",
  limit_reset: null,
  usage_usd: "0.000000",
  usage_daily_usd: "0.000000",
  usage_weekly_usd: "0.000000",
  usage_monthly_usd: "0.000000",
  is_free_tier: false,
  fetched_at: ts,
  ...over,
});

function addAudio() {
  fireEvent.change(screen.getByTestId("upload-file-input"), {
    target: { files: [new File([new Uint8Array(16)], "會議.mp3", { type: "audio/mpeg" })] },
  });
}

async function chooseNone() {
  fireEvent.click(screen.getByTestId("upload-groups"));
  fireEvent.click(await screen.findByTestId("group-none"));
}

beforeEach(() => {
  vi.clearAllMocks();
  keyConfigured = true;
  vi.mocked(pricingApi.get).mockResolvedValue({
    model: "m",
    usd_per_audio_minute: "0.001667",
    source: "openrouter",
  });
  vi.mocked(keyApi.status).mockResolvedValue(keyStatus());
  vi.mocked(dictionaryApi.listGroups).mockResolvedValue([
    { id: "g1", name: "人名", term_count: 2, created_at: ts, updated_at: ts },
  ]);
  vi.mocked(dictionaryApi.listTerms).mockResolvedValue([]);
});

describe("<UploadPage>", () => {
  it("移除贅字的開關預設關閉，切換後提示文字跟著變", async () => {
    renderPage();

    const toggle = screen.getByTestId("upload-clean");
    expect(toggle).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("保留原話，逐字照錄")).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-checked", "true");
    expect(screen.getByText("去掉「嗯、那個」、重說與口誤，較好閱讀")).toBeInTheDocument();
  });

  it("渲染拖放區、語言、警語與底部的預估花費", async () => {
    renderPage();

    expect(screen.getByTestId("upload-page")).toBeInTheDocument();
    expect(screen.getByTestId("upload-dropzone")).toHaveTextContent("單檔上限 5.0 GB");
    expect(screen.getByTestId("upload-language")).toBeInTheDocument();
    // 送出鍵正上方的警語（LAYOUT §5.4）
    expect(
      screen.getByText("原始檔案在轉檔完成後即刪除，請自行保留備份。"),
    ).toBeInTheDocument();

    // 佇列是空的 → 不能送出
    expect(screen.getByTestId("upload-submit")).toBeDisabled();

    expect(screen.getByTestId("upload-estimate")).toHaveTextContent("預估總花費");
    expect(screen.getByTestId("upload-estimate")).not.toHaveTextContent("額度");
  });

  it("選了檔案之後出現佇列，送出鍵可用", async () => {
    renderPage();

    const input = screen.getByTestId("upload-file-input");
    fireEvent.change(input, {
      target: { files: [new File([new Uint8Array(16)], "會議.mp3", { type: "audio/mpeg" })] },
    });

    expect(await screen.findByTestId("upload-queue")).toBeInTheDocument();
    expect(screen.getAllByTestId("upload-queue-item")).toHaveLength(1);
    expect(screen.getByTestId("upload-progress")).toBeInTheDocument();
    // 還沒選詞彙群組 → 停用並顯示提示
    expect(screen.getByTestId("upload-submit")).toBeDisabled();
    expect(screen.getByTestId("upload-group-hint")).toBeInTheDocument();
    await chooseNone();
    await waitFor(() => expect(screen.getByTestId("upload-submit")).toBeEnabled());
    expect(screen.queryByTestId("upload-group-hint")).toBeNull();
  });

  it("不支援的格式會就地顯示錯誤，不進佇列", async () => {
    renderPage();

    fireEvent.change(screen.getByTestId("upload-file-input"), {
      target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] },
    });

    expect(await screen.findByText(/不支援的檔案格式/)).toBeInTheDocument();
    expect(screen.queryByTestId("upload-queue")).toBeNull();
  });

  it("409 openrouter_key_missing：呼叫 useAuth().refresh 重抓登入者資訊", async () => {
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({ status: 409, code: "openrouter_key_missing", message: "no key" }),
    );
    renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    await chooseNone();
    await waitFor(() => expect(screen.getByTestId("upload-submit")).toBeEnabled());
    fireEvent.click(screen.getByTestId("upload-submit"));
    await waitFor(() => expect(refreshMock).toHaveBeenCalled());
  });

  it("沒有 key：橫幅在頁首（dropzone 之前）", async () => {
    keyConfigured = false;
    renderPage();
    const banner = screen.getByTestId("upload-key-banner");
    const dropzone = screen.getByTestId("upload-file-input");
    expect(
      banner.compareDocumentPosition(dropzone) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("沒有 key：橫幅連到 /settings?tab=openrouter，送出鍵停用", async () => {
    keyConfigured = false;
    renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    await chooseNone();
    expect(screen.getByRole("link", { name: "前往設定" })).toHaveAttribute(
      "href",
      "/settings?tab=openrouter",
    );
    expect(screen.getByTestId("upload-submit")).toBeDisabled();
  });

  it("預估用 /pricing 的單價：3 分鐘 → ~$0.01；載入前顯示 —", async () => {
    let resolvePrice: (value: pricingApi.Pricing) => void = () => {};
    vi.mocked(pricingApi.get).mockReturnValue(new Promise((r) => (resolvePrice = r)));
    renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    await waitFor(() => expect(screen.getByTestId("upload-estimate")).toHaveTextContent("—"));
    resolvePrice({ model: "m", usd_per_audio_minute: "0.001667", source: "openrouter" });
    await waitFor(() => expect(screen.getByTestId("upload-estimate")).toHaveTextContent("~$0.01"));
  });

  it("剩餘額度低於預估：顯示警告，送出鍵仍可用", async () => {
    vi.mocked(keyApi.status).mockResolvedValue(keyStatus({ limit_remaining_usd: "0.001000" }));
    renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    await chooseNone();
    expect(await screen.findByTestId("upload-limit-warning")).toBeInTheDocument();
    expect(screen.getByTestId("upload-submit")).toBeEnabled();
  });

  it("key 狀態查不到：不擋送出、沒有警告", async () => {
    vi.mocked(keyApi.status).mockRejectedValue(
      new ApiError({ status: 409, code: "openrouter_key_invalid", message: "bad" }),
    );
    renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    await chooseNone();
    await waitFor(() => expect(keyApi.status).toHaveBeenCalled());
    expect(screen.getByTestId("upload-submit")).toBeEnabled();
    expect(screen.queryByTestId("upload-limit-warning")).toBeNull();
  });

  it("送出時 dictionary_group_ids 照使用者的選擇", async () => {
    vi.mocked(jobsApi.create).mockResolvedValue({
      job: { id: "job-1" } as Job,
      upload: { chunk_size: 16, chunk_count: 1, received_chunks: [], expires_at: ts },
    });
    vi.mocked(jobsApi.uploadChunk).mockResolvedValue({
      received_chunks: 1,
      chunk_count: 1,
      received_bytes: 16,
      size_bytes: 16,
    });
    vi.mocked(jobsApi.completeUpload).mockResolvedValue({ id: "job-1" } as Job);

    renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    fireEvent.click(screen.getByTestId("upload-groups"));
    fireEvent.click(await screen.findByTestId("group-g1"));
    await waitFor(() => expect(screen.getByTestId("upload-submit")).toBeEnabled());
    fireEvent.click(screen.getByTestId("upload-submit"));

    await waitFor(() => expect(jobsApi.create).toHaveBeenCalled());
    expect(vi.mocked(jobsApi.create).mock.calls[0][0].dictionary_group_ids).toEqual(["g1"]);
  });

  it("422 dictionary_group_not_found：toast、重抓詞彙表、選擇重設，失敗列保留", async () => {
    vi.mocked(jobsApi.create).mockRejectedValue(
      new ApiError({ status: 422, code: "dictionary_group_not_found", message: "群組不存在" }),
    );
    const { invalidate } = renderPage();
    addAudio();
    await screen.findByTestId("upload-queue");
    fireEvent.click(screen.getByTestId("upload-groups"));
    fireEvent.click(await screen.findByTestId("group-g1"));
    await waitFor(() => expect(screen.getByTestId("upload-submit")).toBeEnabled());
    fireEvent.click(screen.getByTestId("upload-submit"));

    await waitFor(() => expect(message.fromError).toHaveBeenCalled());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["dictionary"] });
    await waitFor(() =>
      expect(screen.getByTestId("upload-groups")).toHaveTextContent("選擇詞彙群組"),
    );
    expect(screen.getByTestId("upload-submit")).toBeDisabled();
    expect(screen.getAllByTestId("upload-queue-item")).toHaveLength(1);
  });

  it("?resume= 的續傳不需要選擇詞彙群組", async () => {
    vi.mocked(jobsApi.get).mockResolvedValue({
      id: "job-9",
      status: "awaiting_upload",
      original_filename: "會議.mp3",
      mime_type: "audio/mpeg",
      size_bytes: 16,
      duration_ms: null,
      upload: { chunk_size: 16, chunk_count: 1, received_chunks: [], expires_at: ts },
    } as unknown as Job);
    renderPage("/jobs/new?resume=job-9");
    await screen.findByTestId("upload-queue");
    // 檔案要重新選，這之外不需要詞彙群組的選擇
    expect(screen.queryByTestId("upload-group-hint")).toBeNull();
  });
});
