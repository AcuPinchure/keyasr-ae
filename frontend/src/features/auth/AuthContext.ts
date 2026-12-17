import { createContext } from "react";

import type { Me } from "@/lib/api/auth";

export interface AuthContextValue {
  /** `GET /auth/me` 的結果；未登入為 null。 */
  user: Me | null;
  /** 第一次確認 session 的狀態解析完成前為 true。 */
  isLoading: boolean;
  isAuthenticated: boolean;
  isAdmin: boolean;
  /** `must_change_password` — 為真時除改密碼頁外一律擋下。 */
  mustChangePassword: boolean;
  login: (username: string, password: string) => Promise<Me>;
  logout: () => Promise<void>;
  /** 重新抓 `GET /auth/me`（改完個人資料 / 密碼後用）。 */
  refresh: () => Promise<Me | null>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
