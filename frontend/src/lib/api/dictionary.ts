import { z } from "zod";

import { http } from "./client";
import { isoDateSchema } from "./schemas";

/** 個人詞彙表與詞彙群組（spec §6.6）。 */

export const dictionaryTermSchema = z.object({
  id: z.string(),
  term: z.string(),
  description: z.string().nullable(),
  group_ids: z.array(z.string()),
  created_at: isoDateSchema,
  updated_at: isoDateSchema,
});
export type DictionaryTerm = z.infer<typeof dictionaryTermSchema>;

export const dictionaryGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  term_count: z.number(),
  created_at: isoDateSchema,
  updated_at: isoDateSchema,
});
export type DictionaryGroup = z.infer<typeof dictionaryGroupSchema>;

const termListSchema = z.object({ items: z.array(dictionaryTermSchema) });
const groupListSchema = z.object({ items: z.array(dictionaryGroupSchema) });

export const addTermsResultSchema = z.object({
  created: z.array(dictionaryTermSchema),
  /** 已存在的詞（會被加入所選群組；原本沒有說明的會補上）。 */
  existing: z.array(dictionaryTermSchema),
});
export type AddTermsResult = z.infer<typeof addTermsResultSchema>;

/** 與後端限制一致。 */
export const TERM_MAX_LENGTH = 200;
export const DESCRIPTION_MAX_LENGTH = 500;
export const GROUP_NAME_MAX_LENGTH = 100;

export interface TermInput {
  term: string;
  description: string | null;
}

const BASE = "/me/dictionary";

/** `GET /me/dictionary/terms`：不分頁，依加入順序。 */
export async function listTerms(
  options: { signal?: AbortSignal } = {},
): Promise<DictionaryTerm[]> {
  return termListSchema.parse(await http.get<unknown>(`${BASE}/terms`, options)).items;
}

/** `POST /me/dictionary/terms`：一次加多個詞，可同時加入群組。 */
export async function addTerms(body: {
  items: TermInput[];
  group_ids?: string[];
}): Promise<AddTermsResult> {
  return addTermsResultSchema.parse(await http.post<unknown>(`${BASE}/terms`, body));
}

/** `PATCH /me/dictionary/terms/{id}`。 */
export async function updateTerm(
  id: string,
  body: { term?: string; description?: string | null },
): Promise<DictionaryTerm> {
  return dictionaryTermSchema.parse(
    await http.patch<unknown>(`${BASE}/terms/${id}`, body),
  );
}

/** `POST /me/dictionary/terms/bulk-delete`。 */
export async function deleteTerms(ids: string[]): Promise<void> {
  await http.post<void>(`${BASE}/terms/bulk-delete`, { ids });
}

/** `GET /me/dictionary/groups`：依名稱排序。 */
export async function listGroups(
  options: { signal?: AbortSignal } = {},
): Promise<DictionaryGroup[]> {
  return groupListSchema.parse(await http.get<unknown>(`${BASE}/groups`, options)).items;
}

export async function createGroup(name: string): Promise<DictionaryGroup> {
  return dictionaryGroupSchema.parse(await http.post<unknown>(`${BASE}/groups`, { name }));
}

export async function renameGroup(id: string, name: string): Promise<DictionaryGroup> {
  return dictionaryGroupSchema.parse(
    await http.patch<unknown>(`${BASE}/groups/${id}`, { name }),
  );
}

/** 刪除群組；群組裡的詞會保留。 */
export async function deleteGroup(id: string): Promise<void> {
  await http.delete<void>(`${BASE}/groups/${id}`);
}

/** 冪等；回傳更新後的群組（含 term_count）。 */
export async function addMembers(
  groupId: string,
  termIds: string[],
): Promise<DictionaryGroup> {
  return dictionaryGroupSchema.parse(
    await http.post<unknown>(`${BASE}/groups/${groupId}/terms`, { term_ids: termIds }),
  );
}

export async function removeMembers(
  groupId: string,
  termIds: string[],
): Promise<DictionaryGroup> {
  return dictionaryGroupSchema.parse(
    await http.post<unknown>(`${BASE}/groups/${groupId}/terms/remove`, {
      term_ids: termIds,
    }),
  );
}

/**
 * 把使用者貼上的文字拆成詞：
 * - 含 `|` 的行：第一個 `|` 之前是詞，之後是說明（空 → null）。
 * - 不含 `|` 的行：以逗號（含全形）、頓號、分號拆成多個詞，沒有說明。
 * - 空詞丟掉；不分大小寫去重，保留第一次出現的寫法；
 *   若第一次沒有說明而後面重複的有，沿用後者的說明。
 */
export function parseTermLines(raw: string): TermInput[] {
  const out: TermInput[] = [];
  const index = new Map<string, TermInput>();

  const push = (term: string, description: string | null) => {
    if (!term) return;
    const key = term.toLowerCase();
    const existing = index.get(key);
    if (existing) {
      if (existing.description === null && description !== null) {
        existing.description = description;
      }
      return;
    }
    const entry = { term, description };
    index.set(key, entry);
    out.push(entry);
  };

  for (const line of raw.split(/\r?\n|\r/)) {
    const bar = line.indexOf("|");
    if (bar >= 0) {
      const description = line.slice(bar + 1).trim();
      push(line.slice(0, bar).trim(), description === "" ? null : description);
    } else {
      for (const part of line.split(/[,，、;；]+/)) push(part.trim(), null);
    }
  }
  return out;
}
