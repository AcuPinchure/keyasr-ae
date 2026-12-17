import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Copy } from "lucide-react";
import { useTranslation } from "react-i18next";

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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import * as usersApi from "@/lib/api/users";
import type { User } from "@/lib/api/users";
import { message } from "@/lib/message";

import { generatePassword } from "./generatePassword";

export interface ResetPasswordFlowProps {
  /** null = 關閉。 */
  user: User | null;
  onClose: () => void;
}

/**
 * 重設密碼（LAYOUT §5.6）：AlertDialog 二次確認 → 產生隨機密碼 →
 * 成功後**只顯示這一次**（可複製）。對方下次登入會被強制改密碼（API.md §4.4）。
 */
export function ResetPasswordFlow({ user, onClose }: ResetPasswordFlowProps) {
  const { t } = useTranslation();
  const [generated, setGenerated] = useState<string | null>(null);

  const reset = useMutation({
    mutationFn: async (target: User) => {
      const password = generatePassword();
      await usersApi.resetPassword(target.id, { new_password: password });
      return password;
    },
    onSuccess: (password) => {
      setGenerated(password);
      onClose();
    },
    onError: (error) => message.fromError(error),
  });

  const copy = async () => {
    if (!generated) return;
    try {
      await navigator.clipboard.writeText(generated);
      message.success(t("common.copied"));
    } catch {
      message.error(t("users.copyFailed"));
    }
  };

  return (
    <>
      <AlertDialog
        open={user !== null}
        onOpenChange={(next) => {
          if (!next) onClose();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("users.resetPassword")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("users.resetPasswordConfirm", {
                name: user?.display_name ?? user?.username ?? "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                if (user) reset.mutate(user);
              }}
            >
              {t("common.confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Dialog
        open={generated !== null}
        onOpenChange={(next) => {
          if (!next) setGenerated(null);
        }}
      >
        <DialogContent className="max-w-md" closeLabel={t("common.close")}>
          <DialogHeader>
            <DialogTitle>{t("users.resetPasswordResult")}</DialogTitle>
            <DialogDescription className="text-text-secondary">
              {t("users.resetPasswordOnce")}
            </DialogDescription>
          </DialogHeader>

          <div className="flex items-center gap-2 pt-2">
            <code className="flex-1 select-all rounded-md border-0.5 border-border-button bg-bg-input px-3 py-2 text-sm tabular-nums">
              {generated}
            </code>
            <Button variant="outline" size="icon" onClick={() => void copy()}>
              <Copy className="size-4" />
              <span className="sr-only">{t("common.copy")}</span>
            </Button>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setGenerated(null)}>
              {t("common.close")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
