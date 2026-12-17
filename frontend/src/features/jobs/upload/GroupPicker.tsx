import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Checkbox } from "@/components/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { api, queryKeys } from "@/lib/api";
import type { DictionaryTerm } from "@/lib/api/dictionary";
import { cn } from "@/lib/utils";

/** 群組 id 聯集底下不重複的詞數（一個詞可同屬多個群組）。 */
export function countPhrases(
  terms: readonly DictionaryTerm[],
  groupIds: readonly string[],
): number {
  const chosen = new Set(groupIds);
  return terms.filter((term) => term.group_ids.some((id) => chosen.has(id))).length;
}

export interface GroupPickerProps {
  /** `null` = 尚未選擇；`[]` = 不使用詞彙表。 */
  value: string[] | null;
  onChange: (value: string[] | null) => void;
  disabled?: boolean;
}

const MAX_NAMES_SHOWN = 2;

/**
 * 上傳頁的詞彙群組選擇器（spec §7.4）。
 * 「不使用詞彙表」與各群組互斥；第一次選擇前送出鍵維持停用。
 */
export function GroupPicker({ value, onChange, disabled = false }: GroupPickerProps) {
  const { t } = useTranslation();

  const { data: groups = [] } = useQuery({
    queryKey: queryKeys.dictionary.groups(),
    queryFn: ({ signal }) => api.dictionary.listGroups({ signal }),
  });
  const { data: terms = [] } = useQuery({
    queryKey: queryKeys.dictionary.terms(),
    queryFn: ({ signal }) => api.dictionary.listTerms({ signal }),
  });

  const noneChosen = value !== null && value.length === 0;
  const names = (value ?? [])
    .map((id) => groups.find((group) => group.id === id)?.name)
    .filter((name): name is string => Boolean(name));

  let label: string;
  if (value === null) label = t("upload.groupPlaceholder");
  else if (noneChosen) label = t("upload.groupNone");
  else {
    const shown = names.slice(0, MAX_NAMES_SHOWN).join("、");
    const rest = names.length - MAX_NAMES_SHOWN;
    label = rest > 0 ? `${shown} ${t("upload.groupMore", { count: rest })}` : shown;
  }

  function toggleGroup(id: string, checked: boolean) {
    const current = value ?? [];
    onChange(checked ? [...current, id] : current.filter((entry) => entry !== id));
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-4">
        <span className="w-14 text-sm text-text-secondary">{t("upload.dictionary")}</span>
        <Popover>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="upload-groups"
              disabled={disabled}
              className={cn(
                "flex h-8 w-[200px] disabled:cursor-not-allowed disabled:opacity-50 items-center justify-between rounded-md border-0.5 border-border-button bg-bg-input px-3 text-sm",
                value === null && "text-text-secondary",
              )}
            >
              <span className="truncate">{label}</span>
              <ChevronDown className="size-4 shrink-0 opacity-50" aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent align="start" className="w-[240px] p-2">
            <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-bg-card">
              <Checkbox
                data-testid="group-none"
                checked={noneChosen}
                onCheckedChange={(checked) => onChange(checked ? [] : null)}
              />
              {t("upload.groupNone")}
            </label>
            <div className="my-1 border-t-0.5 border-border-button" role="separator" />
            {groups.length === 0 ? (
              <p className="px-2 py-1.5 text-xs text-text-secondary">
                {t("upload.groupEmpty")}{" "}
                <Link to="/dictionary" className="text-accent-primary underline">
                  {t("upload.groupManage")}
                </Link>
              </p>
            ) : (
              groups.map((group) => (
                <label
                  key={group.id}
                  className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-bg-card"
                >
                  <Checkbox
                    data-testid={`group-${group.id}`}
                    checked={(value ?? []).includes(group.id)}
                    onCheckedChange={(checked) => toggleGroup(group.id, checked === true)}
                  />
                  <span className="min-w-0 flex-1 truncate">{group.name}</span>
                  <span className="text-xs tabular-nums text-text-secondary">
                    {t("upload.groupTermCount", { count: group.term_count })}
                  </span>
                </label>
              ))
            )}
          </PopoverContent>
        </Popover>
      </div>
      {value !== null && value.length > 0 ? (
        <p className="pl-[72px] text-xs text-text-secondary" data-testid="upload-phrase-count">
          {t("upload.phraseCount", { count: countPhrases(terms, value) })}
        </p>
      ) : null}
    </div>
  );
}
