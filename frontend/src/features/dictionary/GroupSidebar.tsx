import { useDroppable } from "@dnd-kit/core";
import { MoreHorizontal, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { DictionaryGroup } from "@/lib/api/dictionary";
import { cn } from "@/lib/utils";

import { groupDropId } from "./dnd";
import type { TermScope } from "./termFilters";

interface Props {
  groups: DictionaryGroup[];
  scope: TermScope;
  totalCount: number;
  ungroupedCount: number;
  onSelect: (scope: TermScope) => void;
  onCreate: () => void;
  onRename: (group: DictionaryGroup) => void;
  onDelete: (group: DictionaryGroup) => void;
  onEditMembers: (group: DictionaryGroup) => void;
}

const rowBase =
  "flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-sm transition-colors text-start";

function rowClass(active: boolean) {
  return cn(
    rowBase,
    active
      ? "bg-accent-primary/10 font-medium text-accent-primary"
      : "text-text-primary hover:bg-border-button",
  );
}

/** 左側欄：全部 / 未分組 / 群組。點群組 = 篩選右側表格。 */
export function GroupSidebar({
  groups,
  scope,
  totalCount,
  ungroupedCount,
  onSelect,
  onCreate,
  onRename,
  onDelete,
  onEditMembers,
}: Props) {
  const { t } = useTranslation();
  const single = typeof scope === "object" && scope.groupIds.length === 1 ? scope.groupIds[0] : null;

  return (
    <aside
      className="flex w-56 shrink-0 flex-col gap-0.5 rounded-2xl bg-bg-card p-2"
      data-testid="group-sidebar"
    >
      <button
        type="button"
        className={rowClass(scope === "all")}
        aria-current={scope === "all" ? "true" : undefined}
        data-testid="scope-all"
        onClick={() => onSelect("all")}
      >
        <span>{t("dictionary.scope.all")}</span>
        <span className="tabular-nums text-text-secondary">{totalCount}</span>
      </button>
      <button
        type="button"
        className={rowClass(scope === "ungrouped")}
        aria-current={scope === "ungrouped" ? "true" : undefined}
        data-testid="scope-ungrouped"
        onClick={() => onSelect("ungrouped")}
      >
        <span>{t("dictionary.scope.ungrouped")}</span>
        <span className="tabular-nums text-text-secondary">{ungroupedCount}</span>
      </button>

      <div className="mt-3 flex items-center justify-between px-2 text-xs text-text-secondary">
        <span>{t("dictionary.group.title")}</span>
        <Button
          variant="ghost"
          size="xs"
          data-testid="group-create"
          onClick={onCreate}
        >
          <Plus aria-hidden />
          {t("dictionary.group.new")}
        </Button>
      </div>

      {groups.length === 0 ? (
        <p className="px-2 py-2 text-xs text-text-secondary">{t("dictionary.group.empty")}</p>
      ) : null}

      {groups.map((group) => (
        <GroupRow
          key={group.id}
          group={group}
          active={single === group.id}
          onSelect={() => onSelect({ groupIds: [group.id] })}
          onRename={onRename}
          onDelete={onDelete}
          onEditMembers={onEditMembers}
        />
      ))}
    </aside>
  );
}

/** 群組列：可放下拖來的詞，拖到上方時顯示虛線外框。 */
function GroupRow({
  group,
  active,
  onSelect,
  onRename,
  onDelete,
  onEditMembers,
}: {
  group: DictionaryGroup;
  active: boolean;
  onSelect: () => void;
  onRename: Props["onRename"];
  onDelete: Props["onDelete"];
  onEditMembers: Props["onEditMembers"];
}) {
  const { t } = useTranslation();
  const drop = useDroppable({ id: groupDropId(group.id) });

  return (
    <div
      ref={drop.setNodeRef}
      className={cn(
        rowClass(active),
        "group py-0 pe-1",
        drop.isOver && "outline-dashed outline-1 -outline-offset-1 outline-accent-primary",
      )}
      data-testid="group-row"
    >
      <button
        type="button"
        className="flex h-full min-w-0 flex-1 items-center justify-between gap-2 text-start"
        aria-current={active ? "true" : undefined}
        data-testid={`group-${group.id}`}
        onClick={onSelect}
      >
        <span className="truncate">{group.name}</span>
        <span className="tabular-nums text-text-secondary">{group.term_count}</span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={t("dictionary.group.menu", { name: group.name })}
            data-testid={`group-menu-${group.id}`}
          >
            <MoreHorizontal aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuItem onSelect={() => onEditMembers(group)}>
            {t("dictionary.group.editMembers")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onRename(group)}>
            {t("dictionary.group.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem destructive onSelect={() => onDelete(group)}>
            {t("common.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
