import { useContext } from "react";

import { AuthContext, type AuthContextValue } from "./AuthContext";

/**
 * 取得目前的認證狀態。
 *
 * ```tsx
 * const { user, isAdmin, logout } = useAuth();
 * ```
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth 必須用在 <AuthProvider> 之內");
  return ctx;
}
