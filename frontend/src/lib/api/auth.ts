import { z } from "zod";

import {
  http,
  setAccessToken,
  setRefreshToken,
  getRefreshToken,
  clearTokens,
} from "./client";
import { isoDateSchema, roleSchema } from "./schemas";

/** API.md §2 — 認證。 */

// --- schemas ---------------------------------------------------------------

export const openRouterKeySummarySchema = z.object({
  configured: z.boolean(),
  hint: z.string().nullable(),
});

/** `POST /auth/login` 回的精簡使用者。 */
export const authUserSchema = z.object({
  id: z.string(),
  username: z.string(),
  display_name: z.string().nullable(),
  role: roleSchema,
  must_change_password: z.boolean(),
});
export type AuthUser = z.infer<typeof authUserSchema>;

export const tokenResponseSchema = z.object({
  access_token: z.string(),
  refresh_token: z.string(),
  token_type: z.string(),
  expires_in: z.number(),
  user: authUserSchema,
});
export type TokenResponse = z.infer<typeof tokenResponseSchema>;

/** `GET /auth/me`（API.md §2.4）。 */
export const meSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  display_name: z.string().nullable(),
  role: roleSchema,
  is_active: z.boolean(),
  must_change_password: z.boolean(),
  last_login_at: isoDateSchema.nullable(),
  created_at: isoDateSchema,
  openrouter_key: openRouterKeySummarySchema,
});
export type Me = z.infer<typeof meSchema>;

export const loginRequestSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof loginRequestSchema>;

export const updateMeRequestSchema = z.object({
  display_name: z.string().optional(),
  email: z.string().nullable().optional(),
});
export type UpdateMeRequest = z.infer<typeof updateMeRequestSchema>;

export const changePasswordRequestSchema = z.object({
  current_password: z.string().min(1),
  new_password: z.string().min(12),
});
export type ChangePasswordRequest = z.infer<typeof changePasswordRequestSchema>;

// --- calls -----------------------------------------------------------------

/** `POST /auth/login`。成功後把 token 寫進 client。 */
export async function login(body: LoginRequest): Promise<TokenResponse> {
  const data = await http.post<unknown>("/auth/login", body, { skipAuth: true });
  const parsed = tokenResponseSchema.parse(data);
  setAccessToken(parsed.access_token);
  setRefreshToken(parsed.refresh_token);
  return parsed;
}

/** `POST /auth/logout`。無論後端成敗都清掉本地 token。 */
export async function logout(): Promise<void> {
  const refresh_token = getRefreshToken();
  try {
    if (refresh_token) {
      await http.post<void>("/auth/logout", { refresh_token });
    }
  } finally {
    clearTokens();
  }
}

/** `GET /auth/me`。 */
export async function me(options: { signal?: AbortSignal } = {}): Promise<Me> {
  return meSchema.parse(await http.get<unknown>("/auth/me", options));
}

/** `PATCH /auth/me`（API.md §2.5）。 */
export async function updateMe(body: UpdateMeRequest): Promise<Me> {
  return meSchema.parse(await http.patch<unknown>("/auth/me", body));
}

/** `POST /auth/me/password`（API.md §2.6）。成功後所有 session 被撤銷。 */
export async function changePassword(body: ChangePasswordRequest): Promise<void> {
  await http.post<void>("/auth/me/password", body);
  clearTokens();
}
