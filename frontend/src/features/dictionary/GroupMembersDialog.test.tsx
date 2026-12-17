import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { beforeEach, describe, expect, it, vi } from "vitest";

import * as dictionaryApi from "@/lib/api/dictionary";
import type { DictionaryGroup, DictionaryTerm } from "@/lib/api/dictionary";
import i18n from "@/lib/i18n";

import { GroupMembersDialog } from "./GroupMembersDialog";

vi.mock("@/lib/api/dictionary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/dictionary")>();
  return {
    ...actual,
    listTerms: vi.fn(),
    listGroups: vi.fn(),
    addMembers: vi.fn(),
    removeMembers: vi.fn(),
  };
});

vi.mock("@/lib/message", () => ({
  message: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn(), fromError: vi.fn() },
}));

const NOW = "2026-12-17T00:00:00.000Z";
const term = (id: string, value: string, group_ids: string[]): DictionaryTerm => ({
  id,
  term: value,
  description: null,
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
  term("t1", "KEYPO", ["g1"]),
  term("t2", "OpView", []),
  term("t3", "Ecosia", []),
  term("t4", "心房顫動", ["g2"]),
];
const G1 = group("g1", "產品名稱", 1);
const GROUPS = [G1, group("g2", "醫療用語", 1)];

function renderDialog(onOpenChange = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <GroupMembersDialog group={G1} open onOpenChange={onOpenChange} />
      </QueryClientProvider>
    </I18nextProvider>,
  );
  return onOpenChange;
}

const poolItems = () => screen.queryAllByTestId("pool-item");
const memberItems = () => screen.queryAllByTestId("members-item");
const pick = (item: HTMLElement) => fireEvent.click(within(item).getByRole("checkbox"));
const itemFor = (items: HTMLElement[], name: string) =>
  items.find((el) => within(el).queryByText(name)) as HTMLElement;

beforeEach(() => {
  vi.clearAllMocks();
  // 模擬伺服器：變更後重抓要看到變更後的狀態
  let server = TERMS.map((t) => ({ ...t }));
  const apply = (ids: string[], add: boolean) => {
    server = server.map((t) =>
      ids.includes(t.id)
        ? { ...t, group_ids: add ? [...t.group_ids, "g1"] : t.group_ids.filter((g) => g !== "g1") }
        : t,
    );
    return group("g1", "產品名稱", server.filter((t) => t.group_ids.includes("g1")).length);
  };
  vi.mocked(dictionaryApi.listTerms).mockImplementation(async () => server);
  vi.mocked(dictionaryApi.listGroups).mockResolvedValue(GROUPS);
  vi.mocked(dictionaryApi.addMembers).mockImplementation(async (_g, ids) => apply(ids, true));
  vi.mocked(dictionaryApi.removeMembers).mockImplementation(async (_g, ids) => apply(ids, false));
});

describe("<GroupMembersDialog>", () => {
  it("shows the pool and the members, with members dimmed and checked in the pool", async () => {
    renderDialog();
    await waitFor(() => expect(poolItems()).toHaveLength(4));

    expect(memberItems()).toHaveLength(1);
    expect(memberItems()[0]).toHaveTextContent("KEYPO");

    const dimmed = itemFor(poolItems(), "KEYPO");
    expect(dimmed).toHaveAttribute("data-member", "true");
    expect(within(dimmed).getByText("已在這個群組")).toBeInTheDocument();
    expect(within(dimmed).getByRole("checkbox")).toBeDisabled();
    expect(itemFor(poolItems(), "OpView")).not.toHaveAttribute("data-member");
  });

  it("filters the pool by scope and search", async () => {
    renderDialog();
    await waitFor(() => expect(poolItems()).toHaveLength(4));

    fireEvent.click(screen.getByTestId("pool-chip-ungrouped"));
    expect(poolItems().map((el) => el.textContent)).toEqual(["OpView", "Ecosia"]);

    fireEvent.click(screen.getByTestId("pool-chip-all"));
    fireEvent.click(screen.getByTestId("pool-chip-g2"));
    expect(poolItems()).toHaveLength(1);
    expect(poolItems()[0]).toHaveTextContent("心房顫動");

    fireEvent.click(screen.getByTestId("pool-chip-all"));
    fireEvent.change(screen.getByLabelText("搜尋詞彙池"), { target: { value: "eco" } });
    expect(poolItems()).toHaveLength(1);
    expect(poolItems()[0]).toHaveTextContent("Ecosia");
  });

  it("adds the two selected pool terms with 加入 →", async () => {
    renderDialog();
    await waitFor(() => expect(poolItems()).toHaveLength(4));

    expect(screen.getByTestId("members-add")).toBeDisabled();
    pick(itemFor(poolItems(), "OpView"));
    pick(itemFor(poolItems(), "Ecosia"));
    fireEvent.click(screen.getByTestId("members-add"));

    await waitFor(() => expect(dictionaryApi.addMembers).toHaveBeenCalledTimes(1));
    const [groupId, ids] = vi.mocked(dictionaryApi.addMembers).mock.calls[0];
    expect(groupId).toBe("g1");
    expect([...ids].sort()).toEqual(["t2", "t3"]);
    // 樂觀更新：兩個詞馬上出現在右側
    await waitFor(() => expect(memberItems()).toHaveLength(3));
  });

  it("removes a selected member with ← 移出", async () => {
    renderDialog();
    await waitFor(() => expect(memberItems()).toHaveLength(1));

    pick(memberItems()[0]);
    fireEvent.click(screen.getByTestId("members-remove"));

    await waitFor(() =>
      expect(dictionaryApi.removeMembers).toHaveBeenCalledWith("g1", ["t1"]),
    );
    await waitFor(() => expect(memberItems()).toHaveLength(0));
  });

  it("closes with 完成", async () => {
    const onOpenChange = renderDialog();
    await waitFor(() => expect(poolItems()).toHaveLength(4));

    fireEvent.click(screen.getByTestId("members-done"));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
