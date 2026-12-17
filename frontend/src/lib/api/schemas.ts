import { z } from "zod";

/**
 * 共用 schema 片段。
 *
 * 約定（API.md §1）：
 * - 金額是**字串**（`"12.480000"`），前端不轉 number，只用 lib/format.ts 呈現。
 * - 時間是 ISO-8601 UTC 字串。
 * - 音訊時間軸一律毫秒整數。
 */

/** 金額：字串，可能為 null（無上限 / 尚未計算）。 */
export const usdSchema = z.string();
/** ISO-8601 UTC 字串。 */
export const isoDateSchema = z.string();

export const roleSchema = z.enum(["admin", "user"]);
export type Role = z.infer<typeof roleSchema>;

/** 分頁信封（API.md §1.1）。 */
export function pageSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number(),
    page: z.number(),
    page_size: z.number(),
  });
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export const orderSchema = z.enum(["asc", "desc"]);
export type Order = z.infer<typeof orderSchema>;

export interface PageQuery {
  page?: number;
  page_size?: number;
}

/** 使用者的公開投影（job.owner、segment.edited_by）。 */
export const userRefSchema = z.object({
  id: z.string(),
  username: z.string().optional(),
  display_name: z.string().nullable(),
});
export type UserRef = z.infer<typeof userRefSchema>;

/** 錯誤信封的 error 物件（API.md §3）。 */
export const apiErrorBodySchema = z.object({
  code: z.string(),
  message: z.string(),
  details: z.unknown().optional(),
});
export type ApiErrorBody = z.infer<typeof apiErrorBodySchema>;
