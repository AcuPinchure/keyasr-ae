import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import * as usersApi from "@/lib/api/users";
import type { User } from "@/lib/api/users";
import i18n from "@/lib/i18n";

import { UsersPage } from "./UsersPage";

vi.mock("@/lib/api/users", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/users")>();
  return {
    ...actual,
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    resetPassword: vi.fn(),
    deactivate: vi.fn(),
  };
});

const ME = {
  id: "u-1",
  username: "richard",
  email: null,
  display_name: "Richard Lee",
  role: "admin" as const,
  is_active: true,
  must_change_password: false,
  last_login_at: "2026-09-17T07:04:12.000Z",
  created_at: "2026-09-01T00:00:00.000Z",
};

vi.mock("@/features/auth/useAuth", () => ({
  useAuth: () => ({
    user: ME,
    isLoading: false,
    isAuthenticated: true,
    isAdmin: true,
    mustChangePassword: false,
    login: vi.fn(),
    logout: vi.fn(),
    refresh: vi.fn(),
  }),
}));

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: "u-2",
    username: "alice",
    email: "alice@example.com",
    display_name: "Alice Chen",
    role: "user",
    is_active: true,
    job_count: 14,
    openrouter_key_configured: true,
    last_login_at: "2026-09-16T23:40:12.000Z",
    created_at: "2026-09-02T01:00:00.000Z",
    ...overrides,
  };
}

function renderUsers() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter initialEntries={["/admin/users"]}>
            <UsersPage />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

describe("<UsersPage>", () => {
  beforeEach(() => {
    vi.mocked(usersApi.list).mockResolvedValue({
      items: [
        makeUser({
          id: ME.id,
          username: "richard",
          display_name: "Richard Lee",
          role: "admin",
          openrouter_key_configured: false,
        }),
        makeUser(),
        makeUser({
          id: "u-3",
          username: "bob",
          display_name: "Bob Wang",
          is_active: false,
        }),
      ],
      total: 3,
      page: 1,
      page_size: 20,
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("列出使用者：帳號、角色、狀態與 OpenRouter key", async () => {
    renderUsers();

    const rows = await screen.findAllByTestId("user-row");
    expect(rows).toHaveLength(3);

    expect(within(rows[0]).getByText("richard")).toBeInTheDocument();
    expect(within(rows[0]).getByText("管理者")).toBeInTheDocument();
    expect(within(rows[0]).getByText("未設定")).toBeInTheDocument();

    expect(within(rows[1]).getByText("Alice Chen")).toBeInTheDocument();
    expect(within(rows[1]).getByText("已設定")).toBeInTheDocument();
    expect(within(rows[1]).getByText("啟用")).toBeInTheDocument();

    expect(within(rows[2]).getByText("停用")).toBeInTheDocument();

    expect(screen.getByRole("columnheader", { name: "OpenRouter key" })).toBeInTheDocument();
    expect(screen.queryByText(/額度/)).not.toBeInTheDocument();

    expect(screen.getByTestId("user-create-button")).toHaveTextContent("新增使用者");
  });
});
