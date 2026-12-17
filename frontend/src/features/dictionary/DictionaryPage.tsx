import { useCallback, useMemo, useRef, useState } from "react";
import { DndContext, DragOverlay, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BookText, Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyState } from "@/components/shared/EmptyState";
import { PageContainer } from "@/components/shared/PageContainer";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { SearchInput } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import * as dictionaryApi from "@/lib/api/dictionary";
import type { DictionaryGroup, TermInput } from "@/lib/api/dictionary";
import { queryKeys } from "@/lib/api/queryKeys";
import { message } from "@/lib/message";

import { AddTermsDialog } from "./AddTermsDialog";
import { useDictionaryCache } from "./dictionaryCache";
import { parseDropTarget, resolveDragIds, useDictionarySensors } from "./dnd";
import { FilterChip } from "./FilterChip";
import { GroupMembersDialog } from "./GroupMembersDialog";
import { GroupNameDialog } from "./GroupNameDialog";
import { GroupSidebar } from "./GroupSidebar";
import { SelectionBar } from "./SelectionBar";
import { filterTerms, toggleGroupScope, type TermScope } from "./termFilters";
import { TermTable } from "./TermTable";
import { useMembershipMutation } from "./useMembershipMutation";
import { useTermSelection } from "./useTermSelection";

type GroupDialog = { mode: "create" } | { mode: "rename"; group: DictionaryGroup } | null;

export function DictionaryPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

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

  const [scope, setScope] = useState<TermScope>("all");
  const [search, setSearch] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [groupDialog, setGroupDialog] = useState<GroupDialog>(null);
  const [membersGroupId, setMembersGroupId] = useState<string | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<DictionaryGroup | null>(null);
  // 開啟確認時就記下要刪的 id，關閉動畫期間標題不會閃成「0 個」
  const [pendingDelete, setPendingDelete] = useState<string[] | null>(null);
  const lastDeleteCount = useRef(0);
  if (pendingDelete) lastDeleteCount.current = pendingDelete.length;

  const visible = useMemo(() => filterTerms(terms, scope, search), [terms, scope, search]);
  const visibleIds = useMemo(() => visible.map((term) => term.id), [visible]);
  const selection = useTermSelection(visibleIds);

  const groupNames = useMemo(() => new Map(groups.map((g) => [g.id, g.name])), [groups]);
  const ungroupedCount = useMemo(
    () => terms.filter((term) => term.group_ids.length === 0).length,
    [terms],
  );

  const selectedTerms = useMemo(
    () => terms.filter((term) => selection.selected.has(term.id)),
    [terms, selection.selected],
  );
  const removableGroups = useMemo(() => {
    const used = new Set(selectedTerms.flatMap((term) => term.group_ids));
    return groups.filter((group) => used.has(group.id));
  }, [groups, selectedTerms]);

  // ── 快取輔助 ────────────────────────────────────────────────

  const { writeTerms, snapshot, restore } = useDictionaryCache();

  // ── mutations ──────────────────────────────────────────────

  const membership = useMembershipMutation();

  const removeTerms = useMutation({
    mutationFn: (ids: string[]) => dictionaryApi.deleteTerms(ids),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: queryKeys.dictionary.all });
      const prev = snapshot();
      const idSet = new Set(ids);
      writeTerms((list) => list.filter((term) => !idSet.has(term.id)));
      return prev;
    },
    onError: (e, ids, prev) => {
      restore(prev);
      selection.select(ids);
      message.fromError(e);
    },
    // 樂觀更新 + 回滾只負責即時回饋；結束後一律重抓，避免回滾蓋掉同時進行的其他變更
    onSettled: () => queryClient.invalidateQueries({ queryKey: queryKeys.dictionary.all }),
  });

  const updateTerm = useMutation({
    mutationFn: ({
      id,
      body,
    }: {
      id: string;
      body: { term?: string; description?: string | null };
    }) => dictionaryApi.updateTerm(id, body),
    // 不做樂觀更新：改名可能撞到 term_taken，要讓列留在編輯狀態
    onSuccess: (row) => writeTerms((list) => list.map((term) => (term.id === row.id ? row : term))),
    onError: (e) => message.fromError(e),
  });

  const addTerms = useMutation({
    mutationFn: (vars: { items: TermInput[]; group_ids: string[] }) =>
      dictionaryApi.addTerms(vars),
    onSuccess: (result, vars) => {
      writeTerms((list) => {
        const replaced = new Map(result.existing.map((term) => [term.id, term]));
        const known = new Set(list.map((term) => term.id));
        return [
          ...list.map((term) => replaced.get(term.id) ?? term),
          ...result.created.filter((term) => !known.has(term.id)),
        ];
      });
      const created = result.created.length;
      const existing = result.existing.length;
      if (existing === 0) {
        message.success(t("dictionary.add.resultCreated", { created }));
      } else {
        message.success(
          t(
            vars.group_ids.length > 0
              ? "dictionary.add.resultExistingGrouped"
              : "dictionary.add.resultExisting",
            { created, existing },
          ),
        );
      }
    },
    onError: (e) => message.fromError(e),
  });

  const saveGroup = useMutation({
    mutationFn: (vars: { id?: string; name: string }) =>
      vars.id ? dictionaryApi.renameGroup(vars.id, vars.name) : dictionaryApi.createGroup(vars.name),
    onSuccess: (group, vars) => {
      queryClient.setQueryData<DictionaryGroup[]>(queryKeys.dictionary.groups(), (prev = []) => {
        const next = vars.id
          ? prev.map((g) => (g.id === group.id ? group : g))
          : [...prev, group];
        return next.sort((a, b) => a.name.localeCompare(b.name));
      });
    },
    onError: (e) => message.fromError(e),
  });

  const removeGroup = useMutation({
    mutationFn: (id: string) => dictionaryApi.deleteGroup(id),
    onSuccess: (_void, id) => {
      queryClient.setQueryData<DictionaryGroup[]>(queryKeys.dictionary.groups(), (prev) =>
        prev?.filter((g) => g.id !== id),
      );
      // 詞保留，只是不再屬於這個群組
      writeTerms((list) =>
        list.map((term) =>
          term.group_ids.includes(id)
            ? { ...term, group_ids: term.group_ids.filter((g) => g !== id) }
            : term,
        ),
      );
      setScope((prev) => {
        if (typeof prev !== "object") return prev;
        const rest = prev.groupIds.filter((g) => g !== id);
        return rest.length > 0 ? { groupIds: rest } : "all";
      });
      setDeletingGroup(null);
    },
    onError: (e) => {
      setDeletingGroup(null);
      message.fromError(e);
    },
  });

  const handleUpdate = useCallback(
    (id: string, body: { term?: string; description?: string | null }) =>
      updateTerm.mutateAsync({ id, body }),
    [updateTerm.mutateAsync],
  );
  const handleToggle = selection.toggle;

  // ── 拖放 ───────────────────────────────────────────────────
  const sensors = useDictionarySensors();
  const [dragCount, setDragCount] = useState<number | null>(null);
  const dragIdsFor = (event: { active: { data: { current?: { termId?: string } } } }) => {
    const termId = event.active.data.current?.termId;
    return termId ? resolveDragIds(termId, selection.selected) : [];
  };
  const onDragStart = (event: DragStartEvent) => setDragCount(dragIdsFor(event).length);
  const onDragEnd = (event: DragEndEvent) => {
    setDragCount(null);
    const target = parseDropTarget(event.over?.id);
    // 只有群組能接；全部 / 未分組不是放置目標
    if (target?.kind !== "group") return;
    const ids = dragIdsFor(event);
    if (ids.length > 0) membership.mutate({ groupId: target.id, ids, add: true });
  };

  // ── render ─────────────────────────────────────────────────

  if (termsQuery.isLoading || groupsQuery.isLoading) return <DictionarySkeleton />;

  if (termsQuery.isError || groupsQuery.isError) {
    return (
      <PageContainer data-testid="dictionary-page">
        <EmptyState
          variant="filtered"
          title={t("dictionary.loadFailed")}
          action={
            <Button
              variant="outline"
              onClick={() => {
                void termsQuery.refetch();
                void groupsQuery.refetch();
              }}
            >
              {t("common.retry")}
            </Button>
          }
        />
      </PageContainer>
    );
  }

  const viewedGroupIds = typeof scope === "object" ? scope.groupIds : [];
  const toggleChipGroup = (id: string) => setScope((prev) => toggleGroupScope(prev, id));

  const selectedIds = [...selection.selected];
  const membersGroup = groups.find((g) => g.id === membersGroupId) ?? null;

  return (
    <PageContainer data-testid="dictionary-page">
      <div className="pb-10">
        <div className="mb-4 mt-5 flex items-center justify-between gap-3">
          <h1>{t("dictionary.title")}</h1>
          {/* 這個頁面唯一的 gradient primary（DESIGN-SYSTEM §15） */}
          <Button data-testid="dictionary-add" onClick={() => setAddOpen(true)}>
            <Plus aria-hidden />
            {t("dictionary.addTerms")}
          </Button>
        </div>

        <DndContext
          sensors={sensors}
          onDragStart={onDragStart}
          onDragEnd={onDragEnd}
          onDragCancel={() => setDragCount(null)}
        >
        <div className="flex items-start gap-4">
          <GroupSidebar
            groups={groups}
            scope={scope}
            totalCount={terms.length}
            ungroupedCount={ungroupedCount}
            onSelect={setScope}
            onCreate={() => setGroupDialog({ mode: "create" })}
            onRename={(group) => setGroupDialog({ mode: "rename", group })}
            onDelete={setDeletingGroup}
            onEditMembers={(group) => setMembersGroupId(group.id)}
          />

          <section className="min-w-0 flex-1 overflow-hidden rounded-2xl bg-bg-card">
            <div className="flex flex-wrap items-center gap-2 border-b-0.5 border-border-button px-3 py-2">
              <SearchInput
                value={search}
                placeholder={t("dictionary.searchPlaceholder")}
                aria-label={t("dictionary.searchPlaceholder")}
                wrapperClassName="max-w-[260px]"
                onChange={(event) => setSearch(event.target.value)}
              />
              <span className="text-xs text-text-secondary">{t("dictionary.show")}</span>
              <FilterChip active={scope === "all"} onClick={() => setScope("all")} testId="chip-all">
                {t("dictionary.scope.all")}
              </FilterChip>
              <FilterChip
                active={scope === "ungrouped"}
                onClick={() => setScope("ungrouped")}
                testId="chip-ungrouped"
              >
                {t("dictionary.scope.ungrouped")}
              </FilterChip>
              {groups.map((group) => (
                <FilterChip
                  key={group.id}
                  active={viewedGroupIds.includes(group.id)}
                  onClick={() => toggleChipGroup(group.id)}
                  testId={`chip-${group.id}`}
                >
                  {group.name}
                </FilterChip>
              ))}
            </div>

            {selection.selected.size > 0 ? (
              <SelectionBar
                count={selection.selected.size}
                groups={groups}
                removableGroups={removableGroups}
                onAdd={(groupId) =>
                  membership.mutate({ groupId, ids: selectedIds, add: true })
                }
                onRemove={(groupId) =>
                  membership.mutate({ groupId, ids: selectedIds, add: false })
                }
                onDelete={() => setPendingDelete(selectedIds)}
                onClear={selection.clear}
              />
            ) : null}

            {terms.length === 0 ? (
              <div className="p-5">
                <EmptyState
                  title={t("dictionary.empty")}
                  description={t("dictionary.emptyHint")}
                  icon={<BookText className="size-4" />}
                />
              </div>
            ) : visible.length === 0 ? (
              <EmptyState
                variant="filtered"
                title={t("dictionary.noMatch")}
                action={
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setScope("all");
                      setSearch("");
                    }}
                  >
                    {t("dictionary.clearFilters")}
                  </Button>
                }
              />
            ) : (
              <TermTable
                terms={visible}
                groupNames={groupNames}
                selected={selection.selected}
                onToggle={handleToggle}
                onSelectAll={selection.selectAll}
                onClearSelection={selection.clear}
                onUpdate={handleUpdate}
              />
            )}
          </section>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragCount ? (
            <div
              data-testid="drag-overlay"
              className="w-max rounded-md border-0.5 border-accent-primary bg-bg-card px-3 py-1.5 text-sm font-medium text-accent-primary shadow-lg"
            >
              {t("dictionary.dragCount", { count: dragCount })}
            </div>
          ) : null}
        </DragOverlay>
        </DndContext>
      </div>

      {membersGroup ? (
        <GroupMembersDialog
          key={membersGroup.id}
          group={membersGroup}
          open={membersGroupId !== null}
          onOpenChange={(open) => {
            if (!open) setMembersGroupId(null);
          }}
        />
      ) : null}

      <AddTermsDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        groups={groups}
        defaultGroupIds={viewedGroupIds}
        pending={addTerms.isPending}
        onSubmit={(items, groupIds) => addTerms.mutateAsync({ items, group_ids: groupIds })}
      />

      <GroupNameDialog
        key={groupDialog?.mode === "rename" ? groupDialog.group.id : groupDialog?.mode}
        open={groupDialog !== null}
        onOpenChange={(open) => {
          if (!open) setGroupDialog(null);
        }}
        mode={groupDialog?.mode ?? "create"}
        initialName={groupDialog?.mode === "rename" ? groupDialog.group.name : ""}
        pending={saveGroup.isPending}
        onSubmit={(name) =>
          saveGroup.mutateAsync({
            id: groupDialog?.mode === "rename" ? groupDialog.group.id : undefined,
            name,
          })
        }
      />

      <AlertDialog
        open={deletingGroup !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingGroup(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("dictionary.group.deleteTitle", { name: deletingGroup?.name ?? "" })}
            </AlertDialogTitle>
            <AlertDialogDescription>{t("dictionary.group.deleteBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                if (deletingGroup) removeGroup.mutate(deletingGroup.id);
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={pendingDelete !== null}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("dictionary.selection.deleteTitle", { count: pendingDelete?.length ?? lastDeleteCount.current })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("dictionary.selection.deleteBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (pendingDelete) {
                  removeTerms.mutate(pendingDelete);
                  selection.clear();
                }
              }}
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </PageContainer>
  );
}

/** 形狀對得上真實版面：標題列 + 側欄 + 表格。 */
function DictionarySkeleton() {
  return (
    <PageContainer data-testid="dictionary-skeleton" aria-busy="true">
      <div className="mb-4 mt-5 flex items-center justify-between">
        <Skeleton className="h-8 w-32" />
        <Skeleton className="h-8 w-28" />
      </div>
      <div className="flex items-start gap-4">
        <div className="flex w-56 shrink-0 flex-col gap-2 rounded-2xl bg-bg-card p-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-8 w-full" />
          ))}
        </div>
        <div className="flex-1 rounded-2xl bg-bg-card">
          <div className="flex h-14 items-center gap-4 border-b-0.5 border-border-button px-6">
            <Skeleton className="h-3 w-[25%]" />
            <Skeleton className="h-3 w-[30%]" />
            <Skeleton className="h-3 w-[15%]" />
          </div>
          {Array.from({ length: 8 }).map((_, row) => (
            <div
              key={row}
              className="flex items-center gap-4 border-b-0.5 border-border-button px-6 py-3 last:border-0"
            >
              <Skeleton className="h-4 w-[25%]" />
              <Skeleton className="h-4 w-[30%]" />
              <Skeleton className="h-4 w-[15%]" />
            </div>
          ))}
        </div>
      </div>
    </PageContainer>
  );
}

export default DictionaryPage;
