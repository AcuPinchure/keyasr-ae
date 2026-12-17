import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import * as usersApi from "@/lib/api/users";
import type { User } from "@/lib/api/users";
import i18n from "@/lib/i18n";

import { UserEditDialog } from "./UserEditDialog";

vi.mock("@/lib/api/users", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/users")>();
  return { ...actual, create: vi.fn(), update: vi.fn() };
});

/** jsdom 沒有 ResizeObserver，Radix 的 Checkbox / Select 會用到。 */
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;

const SELF: User = {
  id: "u-1",
  username: "richard",
  email: null,
  display_name: "Richard Lee",
  role: "admin",
  is_active: true,
  job_count: 0,
  openrouter_key_configured: false,
  last_login_at: null,
  created_at: "2026-09-01T00:00:00.000Z",
};

function renderDialog(props: Partial<React.ComponentProps<typeof UserEditDialog>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <I18nextProvider i18n={i18n}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <MemoryRouter>
            <UserEditDialog
              open
              onOpenChange={() => {}}
              user={null}
              currentUserId="u-1"
              {...props}
            />
          </MemoryRouter>
        </TooltipProvider>
      </QueryClientProvider>
    </I18nextProvider>,
  );
}

describe("<UserEditDialog>", () => {
  afterEach(() => vi.clearAllMocks());

  it("編輯自己時鎖住角色與停用（對應後端的 409 cannot_demote_self）", () => {
    renderDialog({ user: SELF, currentUserId: SELF.id });

    expect(screen.getByTestId("user-edit-dialog")).toBeInTheDocument();
    expect(screen.getByTestId("user-role-select")).toBeDisabled();
    expect(screen.getByTestId("user-active-toggle")).toBeDisabled();
    // 帳號建立後不可修改
    expect(screen.getByText("（不可修改）")).toBeInTheDocument();
  });

  it("新增時密碼少於 12 個字元會擋下來", async () => {
    renderDialog({ user: null });

    const dialog = screen.getByTestId("user-edit-dialog");
    fireEvent.change(screen.getByLabelText("帳號"), { target: { value: "carol" } });
    fireEvent.change(screen.getByLabelText("顯示名稱"), {
      target: { value: "Carol Wu" },
    });
    fireEvent.change(screen.getByLabelText("密碼"), { target: { value: "short" } });

    fireEvent.click(within(dialog).getByRole("button", { name: "儲存" }));

    expect(await screen.findByText("密碼最少 12 個字元")).toBeInTheDocument();
    expect(usersApi.create).not.toHaveBeenCalled();
  });

  it("沒有額度輸入框", () => {
    renderDialog({ user: SELF });

    expect(screen.queryByTestId("user-quota-input")).not.toBeInTheDocument();
    expect(screen.queryByText(/額度/)).not.toBeInTheDocument();
  });

  it("PATCH 的內容不含 quota_limit_usd", async () => {
    vi.mocked(usersApi.update).mockResolvedValue(SELF);
    renderDialog({ user: SELF, currentUserId: "someone-else" });

    fireEvent.change(screen.getByLabelText("顯示名稱"), {
      target: { value: "Richard L." },
    });
    fireEvent.click(
      within(screen.getByTestId("user-edit-dialog")).getByRole("button", {
        name: "儲存",
      }),
    );

    await waitFor(() => expect(usersApi.update).toHaveBeenCalledTimes(1));
    const [, body] = vi.mocked(usersApi.update).mock.calls[0];
    expect(body).toEqual({ display_name: "Richard L." });
    expect(body).not.toHaveProperty("quota_limit_usd");
  });
});
