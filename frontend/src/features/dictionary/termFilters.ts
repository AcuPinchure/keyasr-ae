import type { DictionaryTerm } from "@/lib/api/dictionary";

/** 目前看的範圍：全部、未分組，或任選的群組（取聯集）。 */
export type TermScope = "all" | "ungrouped" | { groupIds: string[] };

/** 依範圍與搜尋字串（不分大小寫比對詞與說明）篩選，保留原順序。 */
export function filterTerms(
  terms: DictionaryTerm[],
  scope: TermScope,
  search: string,
): DictionaryTerm[] {
  const needle = search.trim().toLowerCase();
  const wanted = typeof scope === "object" ? new Set(scope.groupIds) : null;

  return terms.filter((term) => {
    if (scope === "ungrouped" && term.group_ids.length > 0) return false;
    if (wanted && !term.group_ids.some((id) => wanted.has(id))) return false;
    if (!needle) return true;
    return (
      term.term.toLowerCase().includes(needle) ||
      (term.description ?? "").toLowerCase().includes(needle)
    );
  });
}

/** 點群組 chip：加入 / 移除該群組；全部移除後回到「全部」。 */
export function toggleGroupScope(scope: TermScope, id: string): TermScope {
  if (typeof scope !== "object") return { groupIds: [id] };
  const rest = scope.groupIds.includes(id)
    ? scope.groupIds.filter((g) => g !== id)
    : [...scope.groupIds, id];
  return rest.length > 0 ? { groupIds: rest } : "all";
}
