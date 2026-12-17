import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DictionaryGroup, DictionaryTerm } from "@/lib/api/dictionary";
import * as dictionaryApi from "@/lib/api/dictionary";
import i18n from "@/lib/i18n";

vi.mock("@/components/ui/popover", () => import("@/test/mockPopover"));

vi.mock("@/lib/api/dictionary", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/dictionary")>();
  return { ...actual, listGroups: vi.fn(), listTerms: vi.fn() };
});

import { GroupPicker, countPhrases } from "./GroupPicker";

/** jsdom 沒有 ResizeObserver，Radix 的 Checkbox 會用到。 */
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const ts = "2026-12-17T00:00:00.000Z";
const group = (id: string, name: string, term_count: number): DictionaryGroup => ({
  id,
  name,
  term_count,
  created_at: ts,
  updated_at: ts,
});
const term = (id: string, group_ids: string[]): DictionaryTerm => ({
  id,
  term: id,
  description: null,
  group_ids,
  created_at: ts,
  updated_at: ts,
});

const TERMS = [term("t1", ["g1"]), term("t2", ["g1", "g2"]), term("t3", ["g2"]), term("t4", [])];

function Harness({
  initial = null,
  disabled = false,
}: {
  initial?: string[] | null;
  disabled?: boolean;
}) {
  const [value, setValue] = useState<string[] | null>(initial);
  return <GroupPicker value={value} onChange={setValue} disabled={disabled} />;
}

function renderPicker(initial: string[] | null = null, disabled = false) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <Harness initial={initial} disabled={disabled} />
        </MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(dictionaryApi.listGroups).mockResolvedValue([
    group("g1", "人名", 2),
    group("g2", "產品", 2),
  ]);
  vi.mocked(dictionaryApi.listTerms).mockResolvedValue(TERMS);
});

describe("countPhrases", () => {
  it("counts distinct terms across overlapping groups", () => {
    expect(countPhrases(TERMS, ["g1", "g2"])).toBe(3);
    expect(countPhrases(TERMS, ["g1"])).toBe(2);
    expect(countPhrases(TERMS, [])).toBe(0);
  });
});

describe("<GroupPicker>", () => {
  it("shows the placeholder until a choice is made", () => {
    renderPicker();
    expect(screen.getByTestId("upload-groups")).toHaveTextContent("選擇詞彙群組");
    expect(screen.queryByTestId("upload-phrase-count")).toBeNull();
  });

  it("is disabled while uploading", () => {
    renderPicker(null, true);
    expect(screen.getByTestId("upload-groups")).toBeDisabled();
  });

  it("options are mutually exclusive and the union count is shown", async () => {
    renderPicker();
    fireEvent.click(screen.getByTestId("upload-groups"));
    await screen.findByTestId("group-g1");

    fireEvent.click(screen.getByTestId("group-none"));
    expect(screen.getByTestId("upload-groups")).toHaveTextContent("不使用詞彙表");
    expect(screen.getByTestId("group-none")).toHaveAttribute("aria-checked", "true");

    // picking a group clears 不使用詞彙表
    fireEvent.click(screen.getByTestId("group-g1"));
    expect(screen.getByTestId("group-none")).toHaveAttribute("aria-checked", "false");
    fireEvent.click(screen.getByTestId("group-g2"));
    await waitFor(() =>
      expect(screen.getByTestId("upload-phrase-count")).toHaveTextContent("將送出 3 個詞"),
    );
    expect(screen.getByTestId("upload-groups")).toHaveTextContent("人名、產品");

    // picking 不使用詞彙表 clears the groups
    fireEvent.click(screen.getByTestId("group-none"));
    expect(screen.getByTestId("group-g1")).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByTestId("upload-phrase-count")).toBeNull();
  });

  it("with no groups offers only 不使用詞彙表 and a link to /dictionary", async () => {
    vi.mocked(dictionaryApi.listGroups).mockResolvedValue([]);
    renderPicker();
    fireEvent.click(screen.getByTestId("upload-groups"));
    expect(await screen.findByTestId("group-none")).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "前往詞彙表建立" })).toHaveAttribute(
      "href",
      "/dictionary",
    );
  });
});
