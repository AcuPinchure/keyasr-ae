import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import * as dictionaryApi from "@/lib/api/dictionary";
import type { DictionaryGroup, DictionaryTerm } from "@/lib/api/dictionary";
import i18n from "@/lib/i18n";
import { message } from "@/lib/message";
import { SettingsPage } from "@/features/settings/SettingsPage";

import { DictionaryPage } from "./DictionaryPage";

vi.mock("@/lib/api/dictionary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/dictionary")>();
  return {
    ...actual,
    listTerms: vi.fn(),
    listGroups: vi.fn(),
    addTerms: vi.fn(),
    updateTerm: vi.fn(),
    deleteTerms: vi.fn(),
    createGroup: vi.fn(),
    renameGroup: vi.fn(),
    deleteGroup: vi.fn(),
    addMembers: vi.fn(),
    removeMembers: vi.fn(),
  };
});

vi.mock("@/lib/message", () => ({
  message: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    fromError: vi.fn(),
  },
}));

// jsdom 裡 Radix DropdownMenu 關閉後會卡住事件迴圈十幾秒（連最小的範例也一樣），
// 選單本身是 Radix 的責任，這裡換成最簡單的開關版本，只驗證頁面的行為。
vi.mock("@/components/ui/dropdown-menu", async () => {
  const React = await import("react");
  const Ctx = React.createContext<{ open: boolean; toggle: () => void }>({
    open: false,
    toggle: () => {},
  });
  return {
    DropdownMenu: ({ children }: { children: React.ReactNode }) => {
      const [open, setOpen] = React.useState(false);
      return (
        <Ctx.Provider value={{ open, toggle: () => setOpen((v) => !v) }}>{children}</Ctx.Provider>
      );
    },
    DropdownMenuTrigger: ({ children }: { children: React.ReactElement }) => {
      const { toggle } = React.useContext(Ctx);
      return React.cloneElement(children, { onClick: toggle });
    },
    DropdownMenuContent: ({ children }: { children: React.ReactNode }) => {
      const { open } = React.useContext(Ctx);
      return open ? <div role="menu">{children}</div> : null;
    },
    DropdownMenuItem: ({
      children,
      onSelect,
      disabled,
    }: {
      children: React.ReactNode;
      onSelect?: () => void;
      disabled?: boolean;
    }) => {
      const { toggle } = React.useContext(Ctx);
      return (
        <button
          role="menuitem"
          disabled={disabled}
          onClick={() => {
            onSelect?.();
            toggle();
          }}
        >
          {children}
        </button>
      );
    },
  };
});

const NOW = "2026-12-17T00:00:00.000Z";
const term = (
  id: string,
  value: string,
  description: string | null,
  group_ids: string[],
): DictionaryTerm => ({
  id,
  term: value,
  description,
  group_ids,
  created_at: NOW,
  updated_at: NOW,
});
const group = (id: string, name: string, term_count: number): DictionaryGroup => ({
  id,
  name,
  term_count,
  created_at: NOW,
  updated_at: NOW,
});

const TERMS = [
  term("t1", "KEYPO", "社群聆聽", ["g1"]),
  term("t2", "OpView", null, []),
  term("t3", "心房顫動", null, ["g2"]),
];
const GROUPS = [group("g1", "產品名稱", 1), group("g2", "醫療用語", 1)];

function renderPage(entry = "/dictionary") {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route path="/dictionary" element={<DictionaryPage />} />
              <Route path="/settings" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

const rows = () => screen.queryAllByTestId("term-row");
const rowFor = (name: string) =>
  rows().find((row) => within(row).queryByText(name)) as HTMLElement;
const check = (name: string) =>
  fireEvent.click(within(rowFor(name)).getByRole("checkbox"));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(dictionaryApi.listTerms).mockResolvedValue(TERMS);
  vi.mocked(dictionaryApi.listGroups).mockResolvedValue(GROUPS);
  vi.mocked(dictionaryApi.addMembers).mockImplementation(async (id) =>
    group(id, "醫療用語", 3),
  );
  vi.mocked(dictionaryApi.removeMembers).mockImplementation(async (id) =>
    group(id, "醫療用語", 0),
  );
});

async function ready() {
  await screen.findByTestId("group-sidebar");
}

describe("<DictionaryPage>", () => {
  it("opens the member editor from the group menu and closes it with 完成", async () => {
    renderPage();
    await ready();

    fireEvent.click(screen.getByTestId("group-menu-g1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "編輯成員" }));
    const dialog = await screen.findByTestId("members-dialog");
    expect(dialog).toHaveTextContent("編輯成員：產品名稱");

    fireEvent.click(screen.getByTestId("members-done"));
    await waitFor(() => expect(screen.queryByTestId("members-dialog")).not.toBeInTheDocument());
  });

  it("lists 全部詞彙 / 未分組 / groups with counts and shows a skeleton first", async () => {
    renderPage();
    expect(screen.getByTestId("dictionary-skeleton")).toBeInTheDocument();
    await ready();

    expect(screen.getByTestId("scope-all")).toHaveTextContent("全部詞彙3");
    expect(screen.getByTestId("scope-ungrouped")).toHaveTextContent("未分組1");
    expect(screen.getByTestId("group-g1")).toHaveTextContent("產品名稱1");
    expect(screen.getByTestId("group-g2")).toHaveTextContent("醫療用語1");
    expect(rows()).toHaveLength(3);
  });

  it("filters the table by the clicked group and by search", async () => {
    renderPage();
    await ready();

    fireEvent.click(screen.getByTestId("group-g2"));
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("心房顫動");

    fireEvent.click(screen.getByTestId("scope-all"));
    fireEvent.change(screen.getByPlaceholderText("搜尋詞彙或說明"), {
      target: { value: "聆聽" },
    });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toHaveTextContent("KEYPO");
  });

  it("adds selected terms to a group from the selection bar", async () => {
    renderPage();
    await ready();

    check("KEYPO");
    check("OpView");
    expect(screen.getByTestId("selection-bar")).toHaveTextContent("已選 2 個");

    // 變更結束後會重抓，所以讓伺服器回傳變更後的狀態
    vi.mocked(dictionaryApi.listTerms).mockResolvedValue([
      term("t1", "KEYPO", "社群聆聽", ["g1", "g2"]),
      term("t2", "OpView", null, ["g2"]),
      TERMS[2],
    ]);
    vi.mocked(dictionaryApi.listGroups).mockResolvedValue([group("g1", "產品名稱", 1), group("g2", "醫療用語", 3)]);
    fireEvent.click(screen.getByTestId("selection-add-group"));
    fireEvent.click(screen.getByRole("menuitem", { name: "醫療用語" }));

    await waitFor(() => expect(dictionaryApi.addMembers).toHaveBeenCalledWith("g2", ["t1", "t2"]));
    // 側欄計數與表格 chips 同步更新（兩個快取一致）
    await waitFor(() => expect(within(rowFor("OpView")).getByText("醫療用語")).toBeInTheDocument());
    expect(screen.getByTestId("group-g2")).toHaveTextContent("醫療用語3");
    expect(screen.getByTestId("scope-ungrouped")).toHaveTextContent("未分組0");
  });

  it("offers 移出群組 only for groups the selection belongs to", async () => {
    renderPage();
    await ready();

    check("OpView");
    expect(screen.queryByTestId("selection-remove-group")).not.toBeInTheDocument();

    check("心房顫動");
    fireEvent.click(screen.getByTestId("selection-remove-group"));
    expect(screen.getByRole("menuitem", { name: "醫療用語" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "產品名稱" })).not.toBeInTheDocument();
  });

  it("deletes selected terms after confirmation", async () => {
    vi.mocked(dictionaryApi.deleteTerms).mockResolvedValue(undefined);
    renderPage();
    await ready();

    vi.mocked(dictionaryApi.listTerms).mockResolvedValue([TERMS[2]]);
    vi.mocked(dictionaryApi.listGroups).mockResolvedValue([group("g1", "產品名稱", 0), group("g2", "醫療用語", 1)]);
    check("KEYPO");
    check("OpView");
    fireEvent.click(screen.getByTestId("selection-delete"));
    expect(dictionaryApi.deleteTerms).not.toHaveBeenCalled();

    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "刪除" }));

    await waitFor(() => expect(dictionaryApi.deleteTerms).toHaveBeenCalledWith(["t1", "t2"]));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByTestId("scope-all")).toHaveTextContent("全部詞彙1");
    expect(screen.getByTestId("group-g1")).toHaveTextContent("產品名稱0");
  });

  it("rolls back a failed membership change and reports the error", async () => {
    const boom = new Error("boom");
    vi.mocked(dictionaryApi.addMembers).mockRejectedValue(boom);
    renderPage();
    await ready();

    check("OpView");
    fireEvent.click(screen.getByTestId("selection-add-group"));
    fireEvent.click(screen.getByRole("menuitem", { name: "醫療用語" }));

    await waitFor(() => expect(message.fromError).toHaveBeenCalledWith(boom));
    await waitFor(() =>
      expect(within(rowFor("OpView")).queryByText("醫療用語")).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId("group-g2")).toHaveTextContent("醫療用語1");
    expect(screen.getByTestId("scope-ungrouped")).toHaveTextContent("未分組1");
  });

  it("rolls back a failed removal", async () => {
    const boom = new Error("boom");
    vi.mocked(dictionaryApi.removeMembers).mockRejectedValue(boom);
    renderPage();
    await ready();

    check("心房顫動");
    fireEvent.click(screen.getByTestId("selection-remove-group"));
    fireEvent.click(screen.getByRole("menuitem", { name: "醫療用語" }));

    await waitFor(() => expect(message.fromError).toHaveBeenCalledWith(boom));
    await waitFor(() =>
      expect(within(rowFor("心房顫動")).getByText("醫療用語")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("group-g2")).toHaveTextContent("醫療用語1");
  });

  it("restores rows, counts and selection when a bulk delete fails", async () => {
    const boom = new Error("boom");
    vi.mocked(dictionaryApi.deleteTerms).mockRejectedValue(boom);
    renderPage();
    await ready();

    check("KEYPO");
    check("OpView");
    fireEvent.click(screen.getByTestId("selection-delete"));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("刪除 2 個詞彙");
    fireEvent.click(within(dialog).getByRole("button", { name: "刪除" }));

    await waitFor(() => expect(message.fromError).toHaveBeenCalledWith(boom));
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(screen.getByTestId("scope-all")).toHaveTextContent("全部詞彙3");
    expect(screen.getByTestId("group-g1")).toHaveTextContent("產品名稱1");
    expect(screen.getByTestId("selection-bar")).toHaveTextContent("已選 2 個");
  });

  it("keeps the row in edit mode and reports the error on term_taken", async () => {
    const taken = new Error("詞已存在");
    vi.mocked(dictionaryApi.updateTerm).mockRejectedValue(taken);
    renderPage();
    await ready();

    const row = rowFor("OpView");
    fireEvent.click(within(row).getByRole("button", { name: "編輯" }));
    fireEvent.change(within(row).getByLabelText("詞彙"), { target: { value: "KEYPO" } });
    fireEvent.click(within(row).getByRole("button", { name: "儲存" }));

    await waitFor(() => expect(message.fromError).toHaveBeenCalledWith(taken));
    expect(dictionaryApi.updateTerm).toHaveBeenCalledWith("t2", { term: "KEYPO" });
    expect(screen.getByDisplayValue("KEYPO")).toBeInTheDocument();
  });

  it("defaults the add dialog to the group being viewed", async () => {
    vi.mocked(dictionaryApi.addTerms).mockResolvedValue({
      created: [term("t9", "新詞", null, ["g1"])],
      existing: [],
    });
    renderPage();
    await ready();

    fireEvent.click(screen.getByTestId("group-g1"));
    fireEvent.click(screen.getByTestId("dictionary-add"));
    fireEvent.change(await screen.findByTestId("add-terms-input"), {
      target: { value: "新詞" },
    });
    fireEvent.click(screen.getByTestId("add-terms-submit"));

    await waitFor(() =>
      expect(dictionaryApi.addTerms).toHaveBeenCalledWith({
        items: [{ term: "新詞", description: null }],
        group_ids: ["g1"],
      }),
    );
  });

  it("blocks submission and reports lines that exceed the limits", async () => {
    renderPage();
    await ready();

    fireEvent.click(screen.getByTestId("dictionary-add"));
    fireEvent.change(await screen.findByTestId("add-terms-input"), {
      target: { value: "x".repeat(201) },
    });
    expect(screen.getByTestId("add-terms-problems")).toHaveTextContent("超過 200 個字");
    expect(screen.getByTestId("add-terms-submit")).toBeDisabled();
  });

  it("reports created and existing counts in a toast", async () => {
    vi.mocked(dictionaryApi.addTerms).mockResolvedValue({
      created: [term("t9", "新詞", null, [])],
      existing: [term("t1", "KEYPO", "社群聆聽", ["g1"])],
    });
    renderPage();
    await ready();

    fireEvent.click(screen.getByTestId("dictionary-add"));
    fireEvent.change(await screen.findByTestId("add-terms-input"), {
      target: { value: "新詞\nKEYPO" },
    });
    fireEvent.click(screen.getByTestId("add-terms-submit"));

    await waitFor(() =>
      expect(message.success).toHaveBeenCalledWith(expect.stringContaining("新增 1 個，1 個已存在")),
    );
  });

  it("renames and deletes a group; delete warns terms are kept", async () => {
    vi.mocked(dictionaryApi.renameGroup).mockResolvedValue(group("g1", "產品", 1));
    vi.mocked(dictionaryApi.deleteGroup).mockResolvedValue(undefined);
    renderPage();
    await ready();

    fireEvent.click(screen.getByTestId("group-menu-g1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "改名" }));
    const input = await screen.findByTestId("group-name-input");
    fireEvent.change(input, { target: { value: "產品" } });
    fireEvent.click(screen.getByTestId("group-name-submit"));
    await waitFor(() => expect(dictionaryApi.renameGroup).toHaveBeenCalledWith("g1", "產品"));
    await waitFor(() => expect(screen.getByTestId("group-g1")).toHaveTextContent("產品1"));

    fireEvent.click(screen.getByTestId("group-menu-g1"));
    fireEvent.click(screen.getByRole("menuitem", { name: "刪除" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("不會被刪除");
    fireEvent.click(within(dialog).getByRole("button", { name: "刪除" }));

    await waitFor(() => expect(dictionaryApi.deleteGroup).toHaveBeenCalledWith("g1"));
    await waitFor(() => expect(screen.queryByTestId("group-g1")).not.toBeInTheDocument());
    // 詞保留，變成未分組
    expect(screen.getByTestId("scope-all")).toHaveTextContent("全部詞彙3");
    expect(screen.getByTestId("scope-ungrouped")).toHaveTextContent("未分組2");
  });

  it("redirects /settings?tab=dictionary to /dictionary", async () => {
    renderPage("/settings?tab=dictionary");
    await ready();
    expect(screen.getByTestId("dictionary-page")).toBeInTheDocument();
  });
});
