import { z } from "zod";

import { http, type QueryParams } from "./client";
import {
  isoDateSchema,
  orderSchema,
  pageSchema,
  roleSchema,
  type Order,
  type Page,
  type PageQuery,
} from "./schemas";

/** API.md §4 — 使用者與帳號（皆需 role=admin）。 */

// --- schemas ---------------------------------------------------------------

export const userSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string().nullable(),
  display_name: z.string().nullable(),
  role: roleSchema,
  is_active: z.boolean(),
  job_count: z.number(),
  openrouter_key_configured: z.boolean(),
  last_login_at: isoDateSchema.nullable(),
  created_at: isoDateSchema,
});
export type User = z.infer<typeof userSchema>;

export const userPageSchema = pageSchema(userSchema);

export const userSortSchema = z.enum(["created_at", "username", "job_count"]);
export type UserSort = z.infer<typeof userSortSchema>;

export interface ListUsersQuery extends PageQuery {
  q?: string;
  role?: z.infer<typeof roleSchema>;
  is_active?: boolean;
  sort?: UserSort;
  order?: Order;
}

export const createUserRequestSchema = z.object({
  username: z.string().min(1),
  display_name: z.string().min(1),
  email: z.string().nullable().optional(),
  password: z.string().min(12),
  role: roleSchema,
});
export type CreateUserRequest = z.infer<typeof createUserRequestSchema>;

export const updateUserRequestSchema = z.object({
  display_name: z.string().optional(),
  email: z.string().nullable().optional(),
  role: roleSchema.optional(),
  is_active: z.boolean().optional(),
});
export type UpdateUserRequest = z.infer<typeof updateUserRequestSchema>;

export const resetPasswordRequestSchema = z.object({
  new_password: z.string().min(12),
});
export type ResetPasswordRequest = z.infer<typeof resetPasswordRequestSchema>;

// --- calls -----------------------------------------------------------------

/** `GET /users`（API.md §4.1）。 */
export async function list(
  query: ListUsersQuery = {},
  options: { signal?: AbortSignal } = {},
): Promise<Page<User>> {
  const data = await http.get<unknown>("/users", {
    query: query as QueryParams,
    signal: options.signal,
  });
  return userPageSchema.parse(data);
}

/** `GET /users/{id}`（API.md §4.3）。 */
export async function get(
  id: string,
  options: { signal?: AbortSignal } = {},
): Promise<User> {
  return userSchema.parse(await http.get<unknown>(`/users/${id}`, options));
}

/** `POST /users`（API.md §4.2）。 */
export async function create(body: CreateUserRequest): Promise<User> {
  return userSchema.parse(await http.post<unknown>("/users", body));
}

/** `PATCH /users/{id}`（API.md §4.3）。 */
export async function update(id: string, body: UpdateUserRequest): Promise<User> {
  return userSchema.parse(await http.patch<unknown>(`/users/${id}`, body));
}

/** `POST /users/{id}/password`（API.md §4.4）— 管理者重設他人密碼。 */
export async function resetPassword(
  id: string,
  body: ResetPasswordRequest,
): Promise<void> {
  await http.post<void>(`/users/${id}/password`, body);
}

/** `DELETE /users/{id}`（API.md §4.5）— **停用**，不是刪除。 */
export async function deactivate(id: string): Promise<void> {
  await http.delete<void>(`/users/${id}`);
}

export const orderValues = orderSchema.options;
