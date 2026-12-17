import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import { ApiError } from "@/lib/api/client";
import * as keyApi from "@/lib/api/openrouterKey";
import i18n from "@/lib/i18n";

let configured = true;
vi.mock("@/features/auth/useAuth", () => ({
  useAuth: () => ({
    isAuthenticated: true,
    user: { id: "u1", openrouter_key: { configured, hint: null } },
  }),
}));

vi.mock("@/lib/api/openrouterKey", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/openrouterKey")>();
  return { ...actual, status: vi.fn() };
});

import { KeyStatusIndicator } from "./KeyStatusIndicator";

const status = (over: Partial<keyApi.KeyStatus> = {}): keyApi.KeyStatus => ({
  label: "k",
  limit_usd: "20.000000",
  limit_remaining_usd: "12.400000",
  limit_reset: null,
  usage_usd: "7.600000",
  usage_daily_usd: "0.500000",
  usage_weekly_usd: "1.000000",
  usage_monthly_usd: "3.000000",
  is_free_tier: false,
  fetched_at: "2026-12-17T00:00:00.000Z",
  ...over,
});

function renderIndicator() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <TooltipProvider>
            <KeyStatusIndicator />
          </TooltipProvider>
        </MemoryRouter>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  configured = true;
});

describe("<KeyStatusIndicator>", () => {
  it("shows 未設定 key and never asks for status when no key", async () => {
    configured = false;
    renderIndicator();
    const el = await screen.findByTestId("key-status");
    expect(el).toHaveAttribute("data-state", "missing");
    expect(el).toHaveTextContent("未設定 key");
    expect(keyApi.status).not.toHaveBeenCalled();
  });

  it("shows remaining amount and warns under 10% of the limit", async () => {
    vi.mocked(keyApi.status).mockResolvedValue(status({ limit_remaining_usd: "1.500000" }));
    renderIndicator();
    const el = await screen.findByTestId("key-status");
    expect(el).toHaveAttribute("data-state", "limited");
    expect(el).toHaveTextContent("$1.50");
    expect(el).toHaveClass("text-state-warning");
  });

  it("does not warn when plenty remains", async () => {
    vi.mocked(keyApi.status).mockResolvedValue(status());
    renderIndicator();
    const el = await screen.findByTestId("key-status");
    expect(el).toHaveTextContent("$12.40");
    expect(el).not.toHaveClass("text-state-warning");
  });

  it("shows 無上限 when the key has no limit", async () => {
    vi.mocked(keyApi.status).mockResolvedValue(
      status({ limit_usd: null, limit_remaining_usd: null }),
    );
    renderIndicator();
    const el = await screen.findByTestId("key-status");
    expect(el).toHaveAttribute("data-state", "unlimited");
    expect(el).toHaveTextContent("無上限");
  });

  it("marks an invalid key", async () => {
    vi.mocked(keyApi.status).mockRejectedValue(
      new ApiError({ status: 409, code: "openrouter_key_invalid", message: "x" }),
    );
    renderIndicator();
    const el = await screen.findByTestId("key-status");
    expect(el).toHaveAttribute("data-state", "invalid");
    expect(el).toHaveTextContent("key 失效");
  });

  it("says 無法取得 when OpenRouter is down", async () => {
    vi.mocked(keyApi.status).mockRejectedValue(
      new ApiError({ status: 502, code: "upstream_unavailable", message: "x" }),
    );
    renderIndicator();
    const el = await screen.findByTestId("key-status");
    expect(el).toHaveAttribute("data-state", "unavailable");
    expect(el).toHaveTextContent("無法取得");
  });
});
