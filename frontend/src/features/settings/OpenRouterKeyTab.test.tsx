import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ApiError } from "@/lib/api/client";
import * as keyApi from "@/lib/api/openrouterKey";
import i18n from "@/lib/i18n";

vi.mock("@/features/auth/useAuth", () => ({
  useAuth: () => ({ refresh: vi.fn().mockResolvedValue(undefined) }),
}));

vi.mock("@/lib/api/openrouterKey", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/openrouterKey")>();
  return { ...actual, get: vi.fn(), set: vi.fn(), remove: vi.fn(), status: vi.fn() };
});

import { OpenRouterKeyTab } from "./OpenRouterKeyTab";

const none = { configured: false, hint: null, updated_at: null };
const have = { configured: true, hint: "sk-or-v1-…abcd", updated_at: "2026-12-17T00:00:00.000Z" };
const status = {
  label: "my key",
  limit_usd: "20.000000",
  limit_remaining_usd: "12.400000",
  limit_reset: "monthly",
  usage_usd: "7.600000",
  usage_daily_usd: "0.500000",
  usage_weekly_usd: "1.000000",
  usage_monthly_usd: "3.000000",
  is_free_tier: false,
  fetched_at: "2026-12-17T00:00:00.000Z",
};

function renderTab() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <OpenRouterKeyTab />
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(keyApi.status).mockResolvedValue(status);
});

describe("<OpenRouterKeyTab>", () => {
  it("saves a trimmed key", async () => {
    vi.mocked(keyApi.get).mockResolvedValue(none);
    vi.mocked(keyApi.set).mockResolvedValue(have);
    renderTab();
    const input = await screen.findByLabelText("OpenRouter API key");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    fireEvent.change(input, { target: { value: "  sk-or-v1-x  " } });
    fireEvent.click(screen.getByTestId("openrouter-key-save"));
    await waitFor(() => expect(keyApi.set).toHaveBeenCalledWith("sk-or-v1-x"));
  });

  it("maps limit_reset through i18n, unknown values fall back to raw", async () => {
    vi.mocked(keyApi.get).mockResolvedValue(have);
    const first = renderTab();
    expect(await screen.findByText("每月")).toBeInTheDocument();
    first.unmount();
    vi.mocked(keyApi.status).mockResolvedValue({ ...status, limit_reset: "yearly" });
    renderTab();
    expect(await screen.findByText("yearly")).toBeInTheDocument();
  });

  it("keeps the input and shows why when the key is refused", async () => {
    vi.mocked(keyApi.get).mockResolvedValue(none);
    vi.mocked(keyApi.set).mockRejectedValue(
      new ApiError({
        status: 422,
        code: "invalid_openrouter_key",
        message: "OpenRouter 不接受這把 key。",
      }),
    );
    renderTab();
    const input = await screen.findByLabelText("OpenRouter API key");
    fireEvent.change(input, { target: { value: "bad-key" } });
    fireEvent.click(screen.getByTestId("openrouter-key-save"));
    expect(await screen.findByTestId("openrouter-key-error")).toHaveTextContent(
      "OpenRouter 不接受這把 key。",
    );
    expect(input).toHaveValue("bad-key");
  });

  it("shows the hint and limits, and removes after confirmation", async () => {
    vi.mocked(keyApi.get).mockResolvedValue(have);
    vi.mocked(keyApi.status).mockResolvedValue(status);
    vi.mocked(keyApi.remove).mockResolvedValue(undefined);
    renderTab();

    expect(await screen.findByTestId("openrouter-key-hint")).toHaveTextContent("sk-or-v1-…abcd");
    expect(await screen.findByText("my key")).toBeInTheDocument();
    expect(screen.getByText("$20.00")).toBeInTheDocument();
    expect(screen.getByText("$12.40")).toBeInTheDocument();
    expect(screen.queryByLabelText("OpenRouter API key")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("openrouter-key-remove"));
    expect(keyApi.remove).not.toHaveBeenCalled();
    fireEvent.click((await screen.findAllByRole("button", { name: "移除" })).at(-1)!);
    await waitFor(() => expect(keyApi.remove).toHaveBeenCalledTimes(1));
  });

  it("reveals the input inline on 更換", async () => {
    vi.mocked(keyApi.get).mockResolvedValue(have);
    vi.mocked(keyApi.status).mockResolvedValue(status);
    renderTab();
    fireEvent.click(await screen.findByTestId("openrouter-key-replace"));
    expect(screen.getByLabelText("OpenRouter API key")).toBeInTheDocument();
  });
});
