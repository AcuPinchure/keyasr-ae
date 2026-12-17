import { useMutation, useQueryClient } from "@tanstack/react-query";

import * as dictionaryApi from "@/lib/api/dictionary";
import type { DictionaryGroup } from "@/lib/api/dictionary";
import { queryKeys } from "@/lib/api/queryKeys";
import { message } from "@/lib/message";

import { useDictionaryCache } from "./dictionaryCache";

export interface MembershipVars {
  groupId: string;
  ids: string[];
  add: boolean;
}

/**
 * 把詞加入 / 移出群組：樂觀更新、失敗回滾並 toast、結束後重抓。
 * 批次列、拖放與成員編輯器共用這一份。
 */
export function useMembershipMutation() {
  const queryClient = useQueryClient();
  const { writeTerms, snapshot, restore } = useDictionaryCache();

  return useMutation({
    mutationFn: ({ groupId, ids, add }: MembershipVars) =>
      add ? dictionaryApi.addMembers(groupId, ids) : dictionaryApi.removeMembers(groupId, ids),
    onMutate: async ({ groupId, ids, add }) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.dictionary.all });
      const prev = snapshot();
      const idSet = new Set(ids);
      writeTerms((list) =>
        list.map((term) => {
          if (!idSet.has(term.id)) return term;
          const has = term.group_ids.includes(groupId);
          if (add === has) return term;
          return {
            ...term,
            group_ids: add
              ? [...term.group_ids, groupId].sort()
              : term.group_ids.filter((id) => id !== groupId),
          };
        }),
      );
      return prev;
    },
    onError: (e, _vars, prev) => {
      restore(prev);
      message.fromError(e);
    },
    // 樂觀更新 + 回滾只負責即時回饋；結束後一律重抓，避免回滾蓋掉同時進行的其他變更
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.dictionary.all }),
    onSuccess: (group) => {
      // 以伺服器回的 term_count 為準
      if (!group) return;
      queryClient.setQueryData<DictionaryGroup[]>(queryKeys.dictionary.groups(), (prev) =>
        prev?.map((g) => (g.id === group.id ? group : g)),
      );
    },
  });
}
