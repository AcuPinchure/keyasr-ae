import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Navigate, Outlet, useLocation } from "react-router";

import { Spinner } from "@/components/shared/Spinner";
import { useAuth } from "@/features/auth/useAuth";
import { message } from "@/lib/message";

/**
 * LAYOUT §3 的三層守衛，由外而內：
 * RequireAuth → RequirePasswordChange → RequireAdmin。
 */

function FullPageSpinner() {
  return (
    <div className="flex size-full items-center justify-center">
      <Spinner size="large" />
    </div>
  );
}

/** 無有效 session → `/login`，並把原路徑存進 `?next=`。 */
export function RequireAuth({ children }: { children?: ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) return <FullPageSpinner />;

  if (!isAuthenticated) {
    const next = `${location.pathname}${location.search}`;
    // 改完密碼後 session 會被撤銷而落到這裡；此時不該把 /change-password 帶進 next，
    // 否則重新登入後會再被送回改密碼頁。
    const skipNext = !next || next === "/" || location.pathname === "/change-password";
    const target = skipNext ? "/login" : `/login?next=${encodeURIComponent(next)}`;
    return <Navigate to={target} replace />;
  }

  return <>{children ?? <Outlet />}</>;
}

/**
 * `must_change_password` 為真時，除 `/change-password` 外一律導向該頁
 * （對應 API.md §2.6 的 `403 password_change_required`）。
 */
export function RequirePasswordChange({ children }: { children?: ReactNode }) {
  const { mustChangePassword } = useAuth();
  const location = useLocation();

  if (mustChangePassword && location.pathname !== "/change-password") {
    return <Navigate to="/change-password" replace />;
  }

  return <>{children ?? <Outlet />}</>;
}

/**
 * 非管理者存取 `/admin/*` → **導向 `/` 並顯示一則 toast**，不顯示 403 頁。
 * 這條路徑只可能由手動輸入網址或舊書籤觸發，把人送回有用的畫面比展示錯誤有用。
 */
export function RequireAdmin({ children }: { children?: ReactNode }) {
  const { isAdmin, isLoading } = useAuth();
  const { t } = useTranslation();
  const warnedRef = useRef(false);

  const blocked = !isLoading && !isAdmin;

  useEffect(() => {
    if (!blocked || warnedRef.current) return;
    warnedRef.current = true;
    message.error(t("errors.forbidden"));
  }, [blocked, t]);

  if (isLoading) return <FullPageSpinner />;
  if (blocked) return <Navigate to="/" replace />;

  return <>{children ?? <Outlet />}</>;
}

/** 已登入的人不該再看到 `/login`。 */
export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { isAuthenticated, isLoading, mustChangePassword } = useAuth();

  if (isLoading) return <FullPageSpinner />;
  if (isAuthenticated) {
    return <Navigate to={mustChangePassword ? "/change-password" : "/"} replace />;
  }
  return <>{children}</>;
}
