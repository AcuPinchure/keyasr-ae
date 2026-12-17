import { useMemo, useState } from "react";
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
import { Textarea } from "@/components/ui/textarea";
import {
  DESCRIPTION_MAX_LENGTH,
  TERM_MAX_LENGTH,
  parseTermLines,
  type DictionaryGroup,
  type TermInput,
} from "@/lib/api/dictionary";
import { cn } from "@/lib/utils";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  groups: DictionaryGroup[];
  /** 預設勾選的群組（目前正在看的群組）。 */
  defaultGroupIds: string[];
  pending: boolean;
  onSubmit: (items: TermInput[], groupIds: string[]) => Promise<unknown>;
}

/** 新增詞彙：一行一個詞，`詞彙 | 說明` 可順便帶說明。 */
export function AddTermsDialog({ open, onOpenChange, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="add-terms-dialog">
        <AddTermsForm onClose={() => onOpenChange(false)} {...rest} />
      </DialogContent>
    </Dialog>
  );
}

function clip(text: string) {
  return text.length > 20 ? `${text.slice(0, 20)}…` : text;
}

function AddTermsForm({
  groups,
  defaultGroupIds,
  pending,
  onSubmit,
  onClose,
}: Omit<Props, "open" | "onOpenChange"> & { onClose: () => void }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");
  const [groupIds, setGroupIds] = useState<string[]>(defaultGroupIds);

  const items = useMemo(() => parseTermLines(draft), [draft]);
  const problems = useMemo(
    () =>
      items.flatMap((item) => {
        const found: string[] = [];
        if (item.term.length > TERM_MAX_LENGTH) {
          found.push(t("dictionary.add.termTooLong", { term: clip(item.term), max: TERM_MAX_LENGTH }));
        }
        if ((item.description?.length ?? 0) > DESCRIPTION_MAX_LENGTH) {
          found.push(
            t("dictionary.add.descriptionTooLong", {
              term: clip(item.term),
              max: DESCRIPTION_MAX_LENGTH,
            }),
          );
        }
        return found;
      }),
    [items, t],
  );
  const canSubmit = items.length > 0 && problems.length === 0;

  async function submit() {
    if (!canSubmit || pending) return;
    try {
      await onSubmit(items, groupIds);
      onClose();
    } catch {
      // 錯誤已由呼叫端提示，保留輸入內容
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("dictionary.add.title")}</DialogTitle>
        <DialogDescription>{t("dictionary.add.intro")}</DialogDescription>
      </DialogHeader>

      <div className="flex flex-col gap-2">
        <Textarea
          autoFocus
          rows={6}
          data-testid="add-terms-input"
          aria-label={t("dictionary.add.title")}
          placeholder={t("dictionary.add.placeholder")}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
        <p className="text-xs text-text-secondary">{t("dictionary.descriptionNote")}</p>
        {problems.length > 0 ? (
          <ul className="text-xs text-state-error" data-testid="add-terms-problems">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        ) : null}
      </div>

      {groups.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-medium">{t("dictionary.add.groups")}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {groups.map((group) => (
              <label
                key={group.id}
                className={cn("flex cursor-pointer items-center gap-2 text-sm")}
              >
                <Checkbox
                  checked={groupIds.includes(group.id)}
                  aria-label={group.name}
                  onCheckedChange={(checked) =>
                    setGroupIds((prev) =>
                      checked ? [...prev, group.id] : prev.filter((id) => id !== group.id),
                    )
                  }
                />
                {group.name}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          data-testid="add-terms-submit"
          disabled={!canSubmit}
          loading={pending}
          onClick={() => void submit()}
        >
          {items.length > 1
            ? t("dictionary.add.submitMany", { count: items.length })
            : t("dictionary.add.submit")}
        </Button>
      </DialogFooter>
    </>
  );
}
