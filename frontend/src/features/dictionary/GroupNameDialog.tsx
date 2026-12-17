import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { GROUP_NAME_MAX_LENGTH } from "@/lib/api/dictionary";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "rename";
  initialName?: string;
  pending: boolean;
  /** 失敗時請 throw / reject，對話框會留著讓使用者改。 */
  onSubmit: (name: string) => Promise<unknown>;
}

/** 新群組與群組改名共用的名稱對話框。 */
export function GroupNameDialog({ open, onOpenChange, ...rest }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="group-name-dialog">
        <GroupNameForm onClose={() => onOpenChange(false)} {...rest} />
      </DialogContent>
    </Dialog>
  );
}

function GroupNameForm({
  mode,
  initialName = "",
  pending,
  onSubmit,
  onClose,
}: Omit<Props, "open" | "onOpenChange"> & { onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialName);
  const trimmed = name.trim();
  const valid = trimmed.length > 0 && trimmed.length <= GROUP_NAME_MAX_LENGTH;

  async function submit() {
    if (!valid || pending) return;
    try {
      await onSubmit(trimmed);
      onClose();
    } catch {
      // 錯誤已由呼叫端提示；留在對話框讓使用者改名
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {t(mode === "create" ? "dictionary.group.createTitle" : "dictionary.group.renameTitle")}
        </DialogTitle>
      </DialogHeader>
      <Input
        autoFocus
        data-testid="group-name-input"
        aria-label={t("dictionary.group.nameLabel")}
        placeholder={t("dictionary.group.namePlaceholder")}
        maxLength={GROUP_NAME_MAX_LENGTH}
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            void submit();
          }
        }}
      />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button
          data-testid="group-name-submit"
          disabled={!valid}
          loading={pending}
          onClick={() => void submit()}
        >
          {t(mode === "create" ? "dictionary.group.create" : "common.save")}
        </Button>
      </DialogFooter>
    </>
  );
}
