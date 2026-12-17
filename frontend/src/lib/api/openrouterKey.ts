import { z } from "zod";

import { http } from "./client";
import { isoDateSchema, usdSchema } from "./schemas";

/** `/me/openrouter-key`：使用者自己的 OpenRouter key。金鑰明文只會出現在 `set` 的請求內文。 */

export const openRouterKeySchema = z.object({
  configured: z.boolean(),
  hint: z.string().nullable(),
  updated_at: isoDateSchema.nullable(),
});
export type OpenRouterKey = z.infer<typeof openRouterKeySchema>;

/** `GET /me/openrouter-key/status`：金額為 6 位小數字串；上限為 null 代表無上限。 */
export const keyStatusSchema = z.object({
  label: z.string().nullable(),
  limit_usd: usdSchema.nullable(),
  limit_remaining_usd: usdSchema.nullable(),
  limit_reset: z.string().nullable(),
  usage_usd: usdSchema,
  usage_daily_usd: usdSchema,
  usage_weekly_usd: usdSchema,
  usage_monthly_usd: usdSchema,
  is_free_tier: z.boolean(),
  fetched_at: isoDateSchema,
});
export type KeyStatus = z.infer<typeof keyStatusSchema>;

type Opts = { signal?: AbortSignal };

export async function get(options: Opts = {}): Promise<OpenRouterKey> {
  return openRouterKeySchema.parse(await http.get<unknown>("/me/openrouter-key", options));
}

export async function set(key: string): Promise<OpenRouterKey> {
  return openRouterKeySchema.parse(await http.put<unknown>("/me/openrouter-key", { key }));
}

export async function remove(): Promise<void> {
  await http.delete<void>("/me/openrouter-key");
}

export async function status(options: Opts = {}): Promise<KeyStatus> {
  return keyStatusSchema.parse(
    await http.get<unknown>("/me/openrouter-key/status", options),
  );
}
