import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { I18nextProvider } from "react-i18next";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

import { TooltipProvider } from "@/components/ui/tooltip";
import i18n from "@/lib/i18n";

import { AuthProvider } from "./AuthProvider";
import { LoginPage } from "./LoginPage";

/** 煙霧測試：登入頁在沒有任何 session 的情況下要能掛起來並顯示四個檢測點。 */
describe("<LoginPage>", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("渲染帳號 / 密碼 / 送出鍵與語言切換器", async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <TooltipProvider>
              <MemoryRouter initialEntries={["/login"]}>
                <LoginPage />
              </MemoryRouter>
            </TooltipProvider>
          </AuthProvider>
        </QueryClientProvider>
      </I18nextProvider>,
    );

    expect(await screen.findByTestId("auth-form")).toBeInTheDocument();
    expect(screen.getByTestId("auth-username")).toBeInTheDocument();
    expect(screen.getByTestId("auth-password")).toBeInTheDocument();
    expect(screen.getByTestId("auth-submit")).toHaveTextContent("登入");
    expect(screen.getByTestId("language-picker")).toBeInTheDocument();
    // 品牌 wordmark 用 live text，需要 Inter；這裡只確認它有渲染
    expect(screen.getByRole("img", { name: "KEYLM" })).toBeInTheDocument();
  });
});
