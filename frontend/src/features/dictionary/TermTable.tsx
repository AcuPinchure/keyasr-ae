import { memo, useState } from "react";
import { useDraggable } from "@dnd-kit/core";
import { Check, GripVertical, Pencil, X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DESCRIPTION_MAX_LENGTH,
  TERM_MAX_LENGTH,
  type DictionaryTerm,
} from "@/lib/api/dictionary";
import { cn } from "@/lib/utils";

import { termDragId } from "./dnd";

/** 數千詞也要順：一次只畫這麼多列，其餘按「顯示更多」。 */
const PAGE_ROWS = 200;

interface Props {
  terms: DictionaryTerm[];
  /** group id → 名稱，用來畫群組 chips。 */
  groupNames: ReadonlyMap<string, string>;
  selected: ReadonlySet<string>;
  onToggle: (id: string, opts: { shift: boolean }) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onUpdate: (
    id: string,
    body: { term?: string; description?: string | null },
  ) => Promise<unknown>;
}

export function TermTable({
  terms,
  groupNames,
  selected,
  onToggle,
  onSelectAll,
  onClearSelection,
  onUpdate,
}: Props) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(PAGE_ROWS);

  const allSelected = terms.length > 0 && selected.size === terms.length;
  const someSelected = selected.size > 0 && !allSelected;
  const shown = terms.slice(0, limit);

  return (
    <div data-testid="term-table">
      <Table containerClassName="rounded-none bg-transparent">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="w-8 pe-0" />
            <TableHead className="w-10">
              <Checkbox
                aria-label={t("dictionary.selectAll")}
                data-testid="select-all"
                checked={allSelected ? true : someSelected ? "indeterminate" : false}
                onCheckedChange={() => (allSelected ? onClearSelection() : onSelectAll())}
              />
            </TableHead>
            <TableHead>{t("dictionary.columns.term")}</TableHead>
            <TableHead>
              {t("dictionary.columns.description")}
              <span className="ms-2 text-xs font-normal text-text-disabled">
                {t("dictionary.descriptionNote")}
              </span>
            </TableHead>
            <TableHead>{t("dictionary.columns.groups")}</TableHead>
            <TableHead className="w-24" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {shown.map((term) => (
            <TermRowMemo
              key={term.id}
              term={term}
              groupNames={groupNames}
              selected={selected.has(term.id)}
              onToggle={onToggle}
              onUpdate={onUpdate}
            />
          ))}
        </TableBody>
      </Table>
      {terms.length > limit ? (
        <div className="flex justify-center py-3">
          <Button
            variant="ghost"
            data-testid="show-more"
            onClick={() => setLimit((n) => n + PAGE_ROWS)}
          >
            {t("dictionary.showMore", { shown: limit, total: terms.length })}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

interface RowProps {
  term: DictionaryTerm;
  groupNames: ReadonlyMap<string, string>;
  selected: boolean;
  onToggle: Props["onToggle"];
  onUpdate: Props["onUpdate"];
}

const TermRowMemo = memo(TermRow);

/** 就地編輯沿用 v2 TermRow 的編輯 / 儲存 / 取消模式。 */
function TermRow({ term, groupNames, selected, onToggle, onUpdate }: RowProps) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [termValue, setTermValue] = useState(term.term);
  const [descValue, setDescValue] = useState(term.description ?? "");
  // 只有把手能開始拖曳，列內的核取方塊與編輯不受影響
  const drag = useDraggable({ id: termDragId(term.id), data: { termId: term.id } });

  const trimmedTerm = termValue.trim();
  const trimmedDesc = descValue.trim();
  const valid =
    trimmedTerm.length > 0 &&
    trimmedTerm.length <= TERM_MAX_LENGTH &&
    trimmedDesc.length <= DESCRIPTION_MAX_LENGTH;
  const changed = trimmedTerm !== term.term || trimmedDesc !== (term.description ?? "");

  function startEdit() {
    setTermValue(term.term);
    setDescValue(term.description ?? "");
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
  }

  async function save() {
    if (!changed) return cancel();
    if (!valid) return;
    const body: { term?: string; description?: string | null } = {};
    if (trimmedTerm !== term.term) body.term = trimmedTerm;
    if (trimmedDesc !== (term.description ?? "")) body.description = trimmedDesc || null;
    try {
      await onUpdate(term.id, body);
      setEditing(false);
    } catch {
      // 錯誤已提示（例如詞已存在），留在編輯狀態讓使用者改
    }
  }

  const keys = (event: React.KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") void save();
    if (event.key === "Escape") cancel();
  };

  return (
    <TableRow
      ref={drag.setNodeRef}
      data-state={selected ? "selected" : undefined}
      data-testid="term-row"
      className={cn(drag.isDragging && "opacity-50")}
    >
      <TableCell className="w-8 pe-0">
        <button
          type="button"
          ref={drag.setActivatorNodeRef}
          aria-label={t("dictionary.dragHandle", { term: term.term })}
          data-testid="drag-handle"
          className="flex size-6 cursor-grab touch-none items-center justify-center rounded-sm text-text-disabled outline-none hover:text-text-primary focus-visible:ring-1 focus-visible:ring-accent-primary active:cursor-grabbing"
          {...drag.attributes}
          {...drag.listeners}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>
      </TableCell>
      <TableCell className="w-10">
        <Checkbox
          checked={selected}
          aria-label={t("dictionary.selectTerm", { term: term.term })}
          // 用 onClick 才拿得到 shiftKey
          onClick={(event) => onToggle(term.id, { shift: event.shiftKey })}
        />
      </TableCell>
      {editing ? (
        <>
          <TableCell>
            <Input
              autoFocus
              value={termValue}
              aria-label={t("dictionary.columns.term")}
              className="h-7"
              onChange={(event) => setTermValue(event.target.value)}
              onKeyDown={keys}
            />
          </TableCell>
          <TableCell>
            <Input
              value={descValue}
              aria-label={t("dictionary.columns.description")}
              className="h-7"
              onChange={(event) => setDescValue(event.target.value)}
              onKeyDown={keys}
            />
          </TableCell>
          <TableCell />
          <TableCell className="text-end">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("common.save")}
              disabled={!valid}
              onClick={() => void save()}
            >
              <Check aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("common.cancel")}
              onClick={cancel}
            >
              <X aria-hidden />
            </Button>
          </TableCell>
        </>
      ) : (
        <>
          <TableCell className="break-all">{term.term}</TableCell>
          <TableCell className={cn("break-all text-text-secondary")}>
            {term.description}
          </TableCell>
          <TableCell>
            <div className="flex flex-wrap gap-1">
              {term.group_ids.map((id) => (
                <span
                  key={id}
                  className="rounded-full bg-border-button px-2 py-0.5 text-xs text-text-secondary"
                >
                  {groupNames.get(id) ?? id}
                </span>
              ))}
            </div>
          </TableCell>
          <TableCell className="text-end">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("common.edit")}
              onClick={startEdit}
            >
              <Pencil aria-hidden />
            </Button>
          </TableCell>
        </>
      )}
    </TableRow>
  );
}
