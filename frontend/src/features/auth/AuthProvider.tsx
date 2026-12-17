import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

import * as authApi from "@/lib/api/auth";
import type { Me } from "@/lib/api/auth";
import {
  clearTokens,
  getRefreshToken,
  refreshAccessToken,
  setUnauthorizedHandler,
} from "@/lib/api/client";

import { AuthContext, type AuthContextValue } from "./AuthContext";

/**
 * 認證狀態（LAYOUT §3.1）。
 *
 * 開機流程：localStorage 有 refresh token → 換一張 access token → `GET /auth/me`。
 * 沒有或換不到就當作未登入，讓 RequireAuth 導向 /login。
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [user, setUser] = useState<Me | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  /** client 的 401 handler 只需要清狀態；導向交給 RequireAuth。 */
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async (): Promise<Me | null> => {
    try {
      const me = await authApi.me();
      if (mountedRef.current) setUser(me);
      return me;
    } catch {
      if (mountedRef.current) setUser(null);
      return null;
    }
  }, []);

  // refresh 失敗 → 清空狀態。導向由 RequireAuth 處理（它知道當前路徑）。
  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (mountedRef.current) setUser(null);
      queryClient.clear();
    });
    return () => setUnauthorizedHandler(null);
  }, [queryClient]);

  // 開機：用 localStorage 的 refresh token 換 session
  useEffect(() => {
    let canceled = false;

    async function bootstrap() {
      if (!getRefreshToken()) {
        if (!canceled) setIsLoading(false);
        return;
      }
      try {
        await refreshAccessToken();
        const me = await authApi.me();
        if (!canceled) setUser(me);
      } catch {
        clearTokens();
        if (!canceled) setUser(null);
      } finally {
        if (!canceled) setIsLoading(false);
      }
    }

    void bootstrap();
    return () => {
      canceled = true;
    };
  }, []);

  const login = useCallback(
    async (username: string, password: string): Promise<Me> => {
      await authApi.login({ username, password });
      // login 的回應只帶精簡使用者，額度與 must_change_password 的完整值要 /auth/me
      const me = await authApi.me();
      setUser(me);
      return me;
    },
    [],
  );

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
      queryClient.clear();
    }
  }, [queryClient]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: user !== null,
      isAdmin: user?.role === "admin",
      mustChangePassword: user?.must_change_password === true,
      login,
      logout,
      refresh,
    }),
    [user, isLoading, login, logout, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
