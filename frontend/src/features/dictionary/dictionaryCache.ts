import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { DictionaryGroup, DictionaryTerm } from "@/lib/api/dictionary";
import { queryKeys } from "@/lib/api/queryKeys";

/** 群組的 term_count 一律由詞彙清單重算，兩個快取才不會互相過期。 */
export function recount(groups: DictionaryGroup[], terms: DictionaryTerm[]): DictionaryGroup[] {
  const counts = new Map<string, number>();
  for (const term of terms) {
    for (const id of term.group_ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return groups.map((group) => ({ ...group, term_count: counts.get(group.id) ?? 0 }));
}

export type DictionarySnapshot = {
  terms: DictionaryTerm[] | undefined;
  groups: DictionaryGroup[] | undefined;
};

/** 詞彙 / 群組快取的讀寫輔助，供頁面與成員編輯器的樂觀更新共用。 */
export function useDictionaryCache() {
  const queryClient = useQueryClient();

  const writeTerms = useCallback(
    (updater: (prev: DictionaryTerm[]) => DictionaryTerm[]) => {
      const next = updater(
        queryClient.getQueryData<DictionaryTerm[]>(queryKeys.dictionary.terms()) ?? [],
      );
      queryClient.setQueryData(queryKeys.dictionary.terms(), next);
      queryClient.setQueryData<DictionaryGroup[]>(queryKeys.dictionary.groups(), (prev) =>
        prev ? recount(prev, next) : prev,
      );
    },
    [queryClient],
  );

  const snapshot = useCallback(
    (): DictionarySnapshot => ({
      terms: queryClient.getQueryData<DictionaryTerm[]>(queryKeys.dictionary.terms()),
      groups: queryClient.getQueryData<DictionaryGroup[]>(queryKeys.dictionary.groups()),
    }),
    [queryClient],
  );

  const restore = useCallback(
    (prev: DictionarySnapshot | undefined) => {
      if (!prev) return;
      queryClient.setQueryData(queryKeys.dictionary.terms(), prev.terms);
      queryClient.setQueryData(queryKeys.dictionary.groups(), prev.groups);
    },
    [queryClient],
  );

  return { writeTerms, snapshot, restore };
}
