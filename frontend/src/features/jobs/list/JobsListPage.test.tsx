import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import type { Job } from "@/lib/api/jobs";
import i18n from "@/lib/i18n";

import { JobsListPage } from "./JobsListPage";

// --- mocks -----------------------------------------------------------------

vi.mock("@/lib/api/jobs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/jobs")>();
  return {
    ...actual,
    list: vi.fn(),
    status: vi.fn(async () => []),
    update: vi.fn(),
    retry: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    abortUpload: vi.fn(),
  };
});

vi.mock("@/features/auth/useAuth", () => ({
  useAuth: () => ({
    user: { id: "user-1", username: "alice", display_name: "Alice Chen", role: "user" },
    isLoading: false,
    isAuthenticated: true,
    isAdmin: false,
    mustChangePassword: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));

import * as jobsApi from "@/lib/api/jobs";

const listMock = vi.mocked(jobsApi.list);

// --- fixtures --------------------------------------------------------------

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    title: "九月部門會議",
    status: "succeeded",
    progress_pct: 100,
    progress_stage: null,
    owner: { id: "user-1", username: "alice", display_name: "Alice Chen" },
    original_filename: "meeting.mp4",
    mime_type: "video/mp4",
    size_bytes: 734003200,
    duration_ms: 4521000,
    language_hint: null,
    dictionary_groups: [],
    detected_language: "zh-TW",
    model: "mai-transcribe-2",
    estimated_cost_usd: "2.280000",
    actual_cost_usd: "2.280000",
    speaker_count: 3,
    segment_count: 12,
    media_available: false,
    can_retry: false,
    error: null,
    upload: null,
    queued_at: null,
    started_at: null,
    finished_at: null,
    created_at: "2026-09-17T07:04:12.000Z",
    updated_at: "2026-09-17T07:18:02.000Z",
    ...overrides,
  };
}

function page(items: Job[]) {
  return { items, total: items.length, page: 1, page_size: 20 };
}

function LocationProbe() {
  const location = useLocation();
  return <span data-testid="location-search">{location.search}</span>;
}

function renderPage(entry = "/") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route
                path="/"
                element={
                  <>
                    <JobsListPage />
                    <LocationProbe />
                  </>
                }
              />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

// --- jsdom 缺的幾個瀏覽器 API（Radix 需要） --------------------------------

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView ??= vi.fn();
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= vi.fn();
  Element.prototype.releasePointerCapture ??= vi.fn();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(jobsApi.status).mockResolvedValue([]);
});

/**
 * Radix 的 trigger 在 Enter 鍵上也會開啟，比 pointer 事件在 jsdom 裡可靠。
 * 開啟 popper 在 jsdom 下相當慢（數秒），所以相關的測試都放寬 timeout。
 */
async function openMenu(trigger: HTMLElement): Promise<HTMLElement> {
  await act(async () => {
    fireEvent.keyDown(trigger, { key: "Enter" });
  });
  return screen.findByRole("menu", undefined, { timeout: 20_000 });
}

const SLOW_TEST_MS = 60_000;

// --- tests -----------------------------------------------------------------

describe("<JobsListPage>", () => {
  it("先畫骨架，資料到了才畫列", async () => {
    listMock.mockResolvedValue(page([makeJob()]));

    renderPage();

    // 首次載入是形狀相符的 skeleton，不是 spinner、不是空狀態（DESIGN-SYSTEM §15）
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByTestId("jobs-list")).toBeNull();

    expect(await screen.findByTestId("jobs-list")).toBeInTheDocument();
    const rows = screen.getAllByTestId("job-row");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent("九月部門會議");
    expect(rows[0]).toHaveTextContent("meeting.mp4");
    expect(within(rows[0]).getByTestId("job-status-pill")).toHaveTextContent("已完成");
  });

  it("沒有擁有者篩選與擁有者欄，API 也不帶 owner_id", async () => {
    listMock.mockResolvedValue(page([makeJob()]));
    renderPage("/?owner_id=user-2");

    await screen.findAllByTestId("job-row");
    expect(screen.queryByTestId("jobs-owner-filter")).toBeNull();
    expect(screen.queryByRole("columnheader", { name: "擁有者" })).toBeNull();
    expect(screen.queryByText("Alice Chen")).toBeNull();
    for (const call of listMock.mock.calls) {
      expect(call[0]).not.toHaveProperty("owner_id");
    }
  }, SLOW_TEST_MS);

  it("狀態多選會寫進 URL query string", async () => {
    listMock.mockResolvedValue(page([makeJob()]));
    renderPage();
    await screen.findByTestId("jobs-list");

    const menu = await openMenu(screen.getByTestId("jobs-status-filter"));

    fireEvent.click(within(menu).getByText("已完成"));
    await waitFor(() =>
      expect(screen.getByTestId("location-search").textContent).toContain(
        "status=succeeded",
      ),
    );

    fireEvent.click(within(menu).getByText("失敗"));
    await waitFor(() => {
      const search = screen.getByTestId("location-search").textContent ?? "";
      expect(search).toContain("status=succeeded");
      expect(search).toContain("status=failed");
    });

    // 送給後端的條件也要帶上兩個 status（API.md §6.1）
    await waitFor(() => {
      const lastCall = listMock.mock.calls.at(-1);
      expect(lastCall?.[0]?.status).toEqual(["failed", "succeeded"]);
    });
  }, SLOW_TEST_MS);

  it("從未有資料顯示 CTA 空狀態，篩選後無結果顯示另一種", async () => {
    listMock.mockResolvedValue(page([]));

    const first = renderPage("/");
    expect(await screen.findByTestId("jobs-empty")).toHaveTextContent(
      "還沒有任何轉檔工作",
    );
    expect(screen.queryByTestId("jobs-empty-filtered")).toBeNull();
    first.unmount();

    renderPage("/?q=%E6%9C%83%E8%AD%B0");
    expect(await screen.findByTestId("jobs-empty-filtered")).toHaveTextContent(
      "找不到符合的項目",
    );
    expect(screen.queryByTestId("jobs-empty")).toBeNull();
  });

  it("can_retry 為真的列，選單裡有「重試」", async () => {
    listMock.mockResolvedValue(
      page([
        makeJob({
          id: "job-failed",
          title: "週會 0910",
          status: "failed",
          can_retry: true,
          media_available: true,
          actual_cost_usd: null,
        }),
      ]),
    );

    renderPage();
    await screen.findByTestId("jobs-list");

    const menu = await openMenu(screen.getByTestId("job-row-menu"));
    expect(within(menu).getByText("重試")).toBeInTheDocument();
    // 只有 succeeded 才給匯出
    expect(within(menu).queryByText("匯出 Markdown")).toBeNull();
  }, SLOW_TEST_MS);

  it("can_retry 為假的列，選單裡沒有「重試」", async () => {
    listMock.mockResolvedValue(page([makeJob({ id: "job-done", title: "客戶訪談 A" })]));

    renderPage();
    await screen.findByTestId("jobs-list");

    const menu = await openMenu(screen.getByTestId("job-row-menu"));
    expect(within(menu).queryByText("重試")).toBeNull();
    expect(within(menu).getByText("匯出 Markdown")).toBeInTheDocument();
    // 擁有者本人 → 可以刪除
    expect(within(menu).getByText("刪除")).toBeInTheDocument();
  }, SLOW_TEST_MS);
});
