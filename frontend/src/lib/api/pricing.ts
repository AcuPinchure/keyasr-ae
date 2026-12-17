import { z } from "zod";

import { http } from "./client";

/** `GET /pricing`：目前模型的每音訊分鐘單價（6 位小數字串）。 */
export const pricingSchema = z.object({
  model: z.string(),
  usd_per_audio_minute: z.string(),
  source: z.enum(["openrouter", "fallback"]),
});
export type Pricing = z.infer<typeof pricingSchema>;

export async function get(options: { signal?: AbortSignal } = {}): Promise<Pricing> {
  return pricingSchema.parse(await http.get<unknown>("/pricing", options));
}
