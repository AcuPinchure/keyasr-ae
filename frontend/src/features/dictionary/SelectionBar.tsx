import { ChevronDown } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DictionaryGroup } from "@/lib/api/dictionary";

interface Props {
  count: number;
  /** 所有群組（加入群組用）。 */
  groups: DictionaryGroup[];
  /** 已選的詞至少有一個屬於的群組（移出群組用）；空 → 不顯示移出群組。 */
  removableGroups: DictionaryGroup[];
  onAdd: (groupId: string) => void;
  onRemove: (groupId: string) => void;
  onDelete: () => void;
  onClear: () => void;
}

/** 選取後出現的批次列。 */
export function SelectionBar({
  count,
  groups,
  removableGroups,
  onAdd,
  onRemove,
  onDelete,
  onClear,
}: Props) {
  const { t } = useTranslation();

  return (
    <div
      className="flex flex-wrap items-center gap-2 border-b-0.5 border-accent-primary/20 bg-accent-primary/5 px-3 py-2 text-sm"
      data-testid="selection-bar"
    >
      <span className="font-medium text-accent-primary">
        {t("dictionary.selection.count", { count })}
      </span>

      <GroupMenu
        label={t("dictionary.selection.addToGroup")}
        testId="selection-add-group"
        emptyLabel={t("dictionary.selection.noGroups")}
        groups={groups}
        onPick={onAdd}
      />
      {removableGroups.length > 0 ? (
        <GroupMenu
          label={t("dictionary.selection.removeFromGroup")}
          testId="selection-remove-group"
          groups={removableGroups}
          onPick={onRemove}
        />
      ) : null}

      <Button variant="danger" data-testid="selection-delete" onClick={onDelete}>
        {t("common.delete")}
      </Button>
      <Button variant="ghost" className="ms-auto" onClick={onClear}>
        {t("dictionary.selection.clear")}
      </Button>
    </div>
  );
}

function GroupMenu({
  label,
  testId,
  groups,
  emptyLabel,
  onPick,
}: {
  label: string;
  testId: string;
  groups: DictionaryGroup[];
  emptyLabel?: string;
  onPick: (groupId: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" data-testid={testId}>
          {label}
          <ChevronDown aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-auto">
        {groups.length === 0 ? (
          <DropdownMenuItem disabled>{emptyLabel}</DropdownMenuItem>
        ) : (
          groups.map((group) => (
            <DropdownMenuItem key={group.id} onSelect={() => onPick(group.id)}>
              {group.name}
            </DropdownMenuItem>
          ))
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
