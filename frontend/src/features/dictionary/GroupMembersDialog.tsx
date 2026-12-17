import { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  DndContext,
  DragOverlay,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useQuery } from "@tanstack/react-query";
import { Check, GripVertical } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { SearchInput } from "@/components/ui/input";
import * as dictionaryApi from "@/lib/api/dictionary";
import type { DictionaryGroup, DictionaryTerm } from "@/lib/api/dictionary";
import { queryKeys } from "@/lib/api/queryKeys";
import { cn } from "@/lib/utils";

import {
  MEMBERS_DROP_ID,
  parseDropTarget,
  POOL_DROP_ID,
  resolveDragIds,
  termDragId,
  useDictionarySensors,
  type DragSide,
} from "./dnd";
import { FilterChip } from "./FilterChip";
import { filterTerms, toggleGroupScope, type TermScope } from "./termFilters";
import { useMembershipMutation } from "./useMembershipMutation";
import { useTermSelection } from "./useTermSelection";

/** 數千詞也要順：每側一次只畫這麼多列。 */
const PAGE_ROWS = 200;

interface Props {
  group: DictionaryGroup;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 穿梭式成員編輯器：左邊詞彙池、右邊本群組成員；每次搬移立即存檔。 */
export function GroupMembersDialog({ group, open, onOpenChange }: Props) {
  const { t } = useTranslation();

  const termsQuery = useQuery({
    queryKey: queryKeys.dictionary.terms(),
    queryFn: ({ signal }) => dictionaryApi.listTerms({ signal }),
  });
  const groupsQuery = useQuery({
    queryKey: queryKeys.dictionary.groups(),
    queryFn: ({ signal }) => dictionaryApi.listGroups({ signal }),
  });
  const terms = useMemo(() => termsQuery.data ?? [], [termsQuery.data]);
  const groups = useMemo(() => groupsQuery.data ?? [], [groupsQuery.data]);

  const membership = useMembershipMutation();

  const [scope, setScope] = useState<TermScope>("all");
  const [poolSearch, setPoolSearch] = useState("");
  const [memberSearch, setMemberSearch] = useState("");

  const isMember = (term: DictionaryTerm) => term.group_ids.includes(group.id);

  const poolTerms = useMemo(() => filterTerms(terms, scope, poolSearch), [terms, scope, poolSearch]);
  const memberTerms = useMemo(
    () => filterTerms(terms.filter((term) => term.group_ids.includes(group.id)), "all", memberSearch),
    [terms, group.id, memberSearch],
  );
  // 已在群組裡的詞不能再選去「加入」
  const poolSelectableIds = useMemo(
    () => poolTerms.filter((term) => !term.group_ids.includes(group.id)).map((term) => term.id),
    [poolTerms, group.id],
  );
  const memberIds = useMemo(() => memberTerms.map((term) => term.id), [memberTerms]);

  const poolSel = useTermSelection(poolSelectableIds);
  const memberSel = useTermSelection(memberIds);

  function move(add: boolean, ids: string[]) {
    if (ids.length === 0) return;
    membership.mutate({ groupId: group.id, ids, add });
    (add ? poolSel : memberSel).clear();
  }

  // ── 拖放：左 → 右 = 加入，右 → 左 = 移出 ───────────────────
  const sensors = useDictionarySensors();
  const [dragging, setDragging] = useState<{ side: DragSide; count: number } | null>(null);

  const dragInfo = (event: { active: { data: { current?: { termId?: string; side?: DragSide } } } }) => {
    const { termId, side } = event.active.data.current ?? {};
    if (!termId || !side) return null;
    const selected = side === "pool" ? poolSel.selected : memberSel.selected;
    return { side, ids: resolveDragIds(termId, selected) };
  };
  const onDragStart = (event: DragStartEvent) => {
    const info = dragInfo(event);
    setDragging(info ? { side: info.side, count: info.ids.length } : null);
  };
  const onDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    const info = dragInfo(event);
    const target = parseDropTarget(event.over?.id);
    if (!info || !target) return;
    if (info.side === "pool" && target.kind === "members") move(true, info.ids);
    if (info.side === "members" && target.kind === "pool") move(false, info.ids);
  };

  const viewedGroupIds = typeof scope === "object" ? scope.groupIds : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="members-dialog"
        className="flex h-[92vh] max-h-[92vh] w-[96vw] max-w-none flex-col gap-4 overflow-hidden"
        closeLabel={t("common.close")}
      >
        <DialogHeader>
          <DialogTitle>{t("dictionary.members.title", { name: group.name })}</DialogTitle>
          <DialogDescription className="text-text-secondary">
            {t("dictionary.members.intro")}
          </DialogDescription>
        </DialogHeader>

        <DndContext
          sensors={sensors}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDragging(null)}
        >
          <div className="grid min-h-0 flex-1 grid-cols-[1fr_auto_1fr] gap-4">
            <Pane
              testId="members-pool"
              dropId={POOL_DROP_ID}
              dropActive={dragging?.side === "members"}
              title={t("dictionary.members.pool")}
              count={poolTerms.length}
            >
              <div className="flex flex-col gap-2 border-b-0.5 border-border-button px-3 py-2">
                <SearchInput
                  value={poolSearch}
                  placeholder={t("dictionary.searchPlaceholder")}
                  aria-label={t("dictionary.members.poolSearch")}
                  onChange={(event) => setPoolSearch(event.target.value)}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <FilterChip
                    active={scope === "all"}
                    onClick={() => setScope("all")}
                    testId="pool-chip-all"
                  >
                    {t("dictionary.scope.all")}
                  </FilterChip>
                  <FilterChip
                    active={scope === "ungrouped"}
                    onClick={() => setScope("ungrouped")}
                    testId="pool-chip-ungrouped"
                  >
                    {t("dictionary.scope.ungrouped")}
                  </FilterChip>
                  {groups.map((g) => (
                    <FilterChip
                      key={g.id}
                      active={viewedGroupIds.includes(g.id)}
                      onClick={() => setScope((prev) => toggleGroupScope(prev, g.id))}
                      testId={`pool-chip-${g.id}`}
                    >
                      {g.name}
                    </FilterChip>
                  ))}
                </div>
              </div>
              <TermList
                side="pool"
                terms={poolTerms}
                selected={poolSel.selected}
                onToggle={poolSel.toggle}
                onSelectAll={poolSel.selectAll}
                onClear={poolSel.clear}
                selectableCount={poolSelectableIds.length}
                isMember={isMember}
                emptyLabel={t("dictionary.noMatch")}
              />
            </Pane>

            <div className="flex flex-col items-center justify-center gap-3">
              <Button
                variant="outline"
                data-testid="members-add"
                disabled={poolSel.selected.size === 0}
                onClick={() => move(true, [...poolSel.selected])}
              >
                {t("dictionary.members.add")}
              </Button>
              <Button
                variant="outline"
                data-testid="members-remove"
                disabled={memberSel.selected.size === 0}
                onClick={() => move(false, [...memberSel.selected])}
              >
                {t("dictionary.members.remove")}
              </Button>
            </div>

            <Pane
              testId="members-list"
              dropId={MEMBERS_DROP_ID}
              dropActive={dragging?.side === "pool"}
              title={t("dictionary.members.current", { name: group.name })}
              count={memberTerms.length}
            >
              <div className="border-b-0.5 border-border-button px-3 py-2">
                <SearchInput
                  value={memberSearch}
                  placeholder={t("dictionary.searchPlaceholder")}
                  aria-label={t("dictionary.members.memberSearch")}
                  onChange={(event) => setMemberSearch(event.target.value)}
                />
              </div>
              <TermList
                side="members"
                terms={memberTerms}
                selected={memberSel.selected}
                onToggle={memberSel.toggle}
                onSelectAll={memberSel.selectAll}
                onClear={memberSel.clear}
                selectableCount={memberIds.length}
                emptyLabel={t("dictionary.members.empty")}
              />
            </Pane>
          </div>

          {/* 放在 body：對話框本身有 transform，fixed 的拖曳影像在裡面會錯位 */}
          {createPortal(
            <DragOverlay dropAnimation={null}>
              {dragging ? (
                <div className="w-max rounded-md border-0.5 border-accent-primary bg-bg-card px-3 py-1.5 text-sm font-medium text-accent-primary shadow-lg">
                  {t("dictionary.dragCount", { count: dragging.count })}
                </div>
              ) : null}
            </DragOverlay>,
            document.body,
          )}
        </DndContext>

        <DialogFooter>
          <Button data-testid="members-done" onClick={() => onOpenChange(false)}>
            {t("dictionary.members.done")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Pane({
  testId,
  dropId,
  dropActive,
  title,
  count,
  children,
}: {
  testId: string;
  dropId: string;
  /** 正在從另一側拖曳 → 這一側是可放下的。 */
  dropActive: boolean;
  title: string;
  count: number;
  children: React.ReactNode;
}) {
  const drop = useDroppable({ id: dropId });
  return (
    <section
      ref={drop.setNodeRef}
      data-testid={testId}
      className={cn(
        "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-2xl bg-bg-card",
        dropActive && "outline-dashed outline-1 -outline-offset-1 outline-border-default",
        dropActive && drop.isOver && "outline-accent-primary",
      )}
    >
      <div className="flex items-center justify-between border-b-0.5 border-border-button px-3 py-2 text-sm font-medium">
        <span className="truncate">{title}</span>
        <span className="tabular-nums text-text-secondary">{count}</span>
      </div>
      {children}
    </section>
  );
}

function TermList({
  side,
  terms,
  selected,
  onToggle,
  onSelectAll,
  onClear,
  selectableCount,
  isMember,
  emptyLabel,
}: {
  side: DragSide;
  terms: DictionaryTerm[];
  selected: ReadonlySet<string>;
  onToggle: (id: string, opts: { shift: boolean }) => void;
  onSelectAll: () => void;
  onClear: () => void;
  selectableCount: number;
  /** 只有詞彙池傳入：已在本群組的詞淡化並標 ✓。 */
  isMember?: (term: DictionaryTerm) => boolean;
  emptyLabel: string;
}) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(PAGE_ROWS);
  const allSelected = selectableCount > 0 && selected.size === selectableCount;
  const someSelected = selected.size > 0 && !allSelected;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <label className="flex items-center gap-2 border-b-0.5 border-border-button px-3 py-1.5 text-xs text-text-secondary">
        <Checkbox
          aria-label={t("dictionary.selectAll")}
          data-testid={`${side}-select-all`}
          disabled={selectableCount === 0}
          checked={allSelected ? true : someSelected ? "indeterminate" : false}
          onCheckedChange={() => (allSelected ? onClear() : onSelectAll())}
        />
        {selected.size > 0
          ? t("dictionary.selection.count", { count: selected.size })
          : t("dictionary.selectAll")}
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto scrollbar-auto" data-testid={`${side}-rows`}>
        {terms.length === 0 ? (
          <p className="p-6 text-center text-sm text-text-secondary">{emptyLabel}</p>
        ) : (
          terms.slice(0, limit).map((term) => (
            <TermItem
              key={term.id}
              side={side}
              term={term}
              member={isMember?.(term) ?? false}
              selected={selected.has(term.id)}
              onToggle={onToggle}
            />
          ))
        )}
        {terms.length > limit ? (
          <div className="flex justify-center py-3">
            <Button variant="ghost" onClick={() => setLimit((n) => n + PAGE_ROWS)}>
              {t("dictionary.showMore", { shown: limit, total: terms.length })}
            </Button>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function TermItem({
  side,
  term,
  member,
  selected,
  onToggle,
}: {
  side: DragSide;
  term: DictionaryTerm;
  member: boolean;
  selected: boolean;
  onToggle: (id: string, opts: { shift: boolean }) => void;
}) {
  const { t } = useTranslation();
  const drag = useDraggable({
    id: termDragId(term.id, side),
    data: { termId: term.id, side },
    disabled: member,
  });

  return (
    <div
      ref={drag.setNodeRef}
      data-testid={`${side}-item`}
      data-member={member ? "true" : undefined}
      data-state={selected ? "selected" : undefined}
      className={cn(
        "flex items-center gap-2 border-b-0.5 border-border-button px-3 py-1.5 text-sm last:border-0",
        "data-[state=selected]:bg-accent-primary/5",
        member && "opacity-50",
        drag.isDragging && "opacity-50",
      )}
    >
      {member ? (
        <span className="size-6 shrink-0" />
      ) : (
        <button
          type="button"
          ref={drag.setActivatorNodeRef}
          aria-label={t("dictionary.dragHandle", { term: term.term })}
          className="flex size-6 shrink-0 cursor-grab touch-none items-center justify-center rounded-sm text-text-disabled outline-none hover:text-text-primary focus-visible:ring-1 focus-visible:ring-accent-primary active:cursor-grabbing"
          {...drag.attributes}
          {...drag.listeners}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      )}
      <Checkbox
        checked={selected}
        disabled={member}
        aria-label={t("dictionary.selectTerm", { term: term.term })}
        onClick={(event) => onToggle(term.id, { shift: event.shiftKey })}
      />
      <span className="min-w-0 flex-1 break-all">
        {term.term}
        {term.description ? (
          <span className="ms-2 text-xs text-text-secondary">{term.description}</span>
        ) : null}
      </span>
      {member ? (
        <span
          className="flex shrink-0 items-center gap-1 text-xs text-text-secondary"
          title={t("dictionary.members.inGroup")}
        >
          <Check className="size-3.5" aria-hidden />
          <span className="sr-only">{t("dictionary.members.inGroup")}</span>
        </span>
      ) : null}
    </div>
  );
}
