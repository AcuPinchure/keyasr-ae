import { useEffect, useMemo, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";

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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { SimpleTooltip } from "@/components/ui/tooltip";
import { isApiError } from "@/lib/api/client";
import { queryKeys } from "@/lib/api/queryKeys";
import * as usersApi from "@/lib/api/users";
import type { UpdateUserRequest, User } from "@/lib/api/users";
import { message } from "@/lib/message";

/**
 * 新增 / 編輯使用者（LAYOUT §5.6）。**都走 Dialog，不另開頁面。**
 *
 * - 帳號建立後不可修改（它是登入識別碼）
 * - 額度上限可以低於已用金額，UI 出警語但仍允許送出（API.md §9.3 刻意允許）
 * - 管理者不能改自己的角色 / 停用自己（對應後端 409 cannot_demote_self）
 */

const schema = z.object({
  username: z.string().trim(),
  display_name: z.string().trim(),
  email: z.string().trim(),
  password: z.string(),
  role: z.enum(["admin", "user"]),
  /** 勾選 = 停用此帳號（與 API 的 is_active 相反）。 */
  disabled: z.boolean(),
});

export type UserFormValues = z.infer<typeof schema>;

/** 後端 409 的 code → 該顯示在哪個欄位底下。 */
const FIELD_BY_CODE: Record<string, keyof UserFormValues> = {
  username_taken: "username",
  email_taken: "email",
  cannot_demote_self: "role",
  last_admin: "role",
  cannot_disable_self: "disabled",
};

export interface UserEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = 新增模式。 */
  user: User | null;
  /** 目前登入者的 id，用來鎖住自己的角色與啟用狀態。 */
  currentUserId?: string | null;
}

export function UserEditDialog({
  open,
  onOpenChange,
  user,
  currentUserId,
}: UserEditDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();

  const isCreate = user === null;
  const isSelf = Boolean(user && currentUserId && user.id === currentUserId);

  const resolver = useMemo(
    () =>
      zodResolver(
        schema.superRefine((values, ctx) => {
        if (values.display_name.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["display_name"],
            message: t("users.errors.displayNameRequired"),
          });
        }
        if (values.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["email"],
            message: t("users.errors.invalidEmail"),
          });
        }
        if (isCreate) {
          if (values.username.length === 0) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["username"],
              message: t("users.errors.usernameRequired"),
            });
          }
          if (values.password.length < 12) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["password"],
              message: t("users.errors.passwordTooShort"),
            });
          }
        }
        }),
      ),
    [isCreate, t],
  );

  const form = useForm<UserFormValues>({
    resolver,
    defaultValues: emptyValues(),
  });

  useEffect(() => {
    if (!open) return;
    form.reset(user ? valuesFromUser(user) : emptyValues());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user?.id]);

  const save = useMutation({
    mutationFn: async (values: UserFormValues) => {
      if (isCreate) {
        return usersApi.create({
          username: values.username,
          display_name: values.display_name,
          email: values.email ? values.email : null,
          password: values.password,
          role: values.role,
        });
      }

      // 只送有變的欄位
      const patch: UpdateUserRequest = {};
      if (values.display_name !== (user?.display_name ?? "")) {
        patch.display_name = values.display_name;
      }
      if (values.email !== (user?.email ?? "")) {
        patch.email = values.email ? values.email : null;
      }
      if (values.role !== user?.role) patch.role = values.role;
      if (values.disabled === (user?.is_active ?? true)) {
        patch.is_active = !values.disabled;
      }

      if (Object.keys(patch).length === 0) return user as User;
      return usersApi.update(user!.id, patch);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.users.all });
      message.success(t(isCreate ? "users.created" : "users.updated"));
      onOpenChange(false);
    },
    onError: (error: unknown) => {
      if (isApiError(error)) {
        const field = FIELD_BY_CODE[error.code];
        if (field) {
          form.setError(field, { message: error.message });
          return;
        }
        form.setError("root", { message: error.message });
        return;
      }
      message.fromError(error);
    },
  });

  const errors = form.formState.errors;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="user-edit-dialog" closeLabel={t("common.close")}>
        <DialogHeader>
          <DialogTitle>
            {t(isCreate ? "users.createTitle" : "users.editTitle")}
          </DialogTitle>
          <DialogDescription className="text-text-secondary">
            {t("users.usernameImmutable")}
          </DialogDescription>
        </DialogHeader>

        <form
          className="flex flex-col gap-5 pt-2"
          noValidate
          onSubmit={form.handleSubmit((values) => save.mutate(values))}
        >
          {/* 帳號 */}
          <Field label={t("users.columns.username")} error={errors.username?.message}>
            {isCreate ? (
              <Input
                autoFocus
                className="max-w-[240px]"
                aria-label={t("users.columns.username")}
                {...form.register("username")}
              />
            ) : (
              <p className="text-sm">
                {user?.username}{" "}
                <span className="text-text-secondary">{t("common.readonly")}</span>
              </p>
            )}
          </Field>

          <Field
            label={t("users.columns.displayName")}
            error={errors.display_name?.message}
          >
            <Input
              className="max-w-[320px]"
              aria-label={t("users.columns.displayName")}
              {...form.register("display_name")}
            />
          </Field>

          <Field label={t("users.email")} error={errors.email?.message}>
            <Input
              className="max-w-[320px]"
              placeholder={t("common.optional")}
              aria-label={t("users.email")}
              {...form.register("email")}
            />
          </Field>

          {isCreate ? (
            <Field label={t("users.password")} error={errors.password?.message}>
              <Input
                type="password"
                className="max-w-[320px]"
                aria-label={t("users.password")}
                {...form.register("password")}
              />
              <p className="mt-1 text-xs text-text-secondary">
                {t("users.passwordHint")}
              </p>
            </Field>
          ) : null}

          {/* 角色 */}
          <Field label={t("users.columns.role")} error={errors.role?.message}>
            <SimpleTooltip content={isSelf ? t("users.cannotChangeOwnRole") : ""}>
              <span className="inline-block max-w-[240px]">
                <Select
                  value={form.watch("role")}
                  onValueChange={(value) =>
                    form.setValue("role", value as UserFormValues["role"], {
                      shouldDirty: true,
                    })
                  }
                  disabled={isSelf}
                >
                  <SelectTrigger
                    data-testid="user-role-select"
                    className="w-[240px]"
                    aria-label={t("users.columns.role")}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="user">{t("users.roleUser")}</SelectItem>
                    <SelectItem value="admin">{t("users.roleAdmin")}</SelectItem>
                  </SelectContent>
                </Select>
              </span>
            </SimpleTooltip>
          </Field>

          {/* 停用 */}
          {!isCreate ? (
            <div className="flex flex-col gap-1">
              <SimpleTooltip content={isSelf ? t("users.cannotDisableSelf") : ""}>
                <label className="inline-flex w-fit items-center gap-2 text-sm text-text-secondary">
                  <Checkbox
                    data-testid="user-active-toggle"
                    checked={form.watch("disabled")}
                    disabled={isSelf}
                    onCheckedChange={(checked) =>
                      form.setValue("disabled", checked === true, {
                        shouldDirty: true,
                      })
                    }
                  />
                  {t("users.deactivateAccount")}
                </label>
              </SimpleTooltip>
              {errors.disabled?.message ? (
                <p className="text-xs text-state-error">{errors.disabled.message}</p>
              ) : null}
            </div>
          ) : null}

          {errors.root?.message ? (
            <p className="text-xs text-state-error">{errors.root.message}</p>
          ) : null}

          <DialogFooter className="mt-3">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common.cancel")}
            </Button>
            {/* Dialog 開著時它是畫面上唯一可見的主要動作 */}
            <Button type="submit" loading={save.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  error,
  alignTop,
  children,
}: {
  label: string;
  error?: string;
  alignTop?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={`grid grid-cols-[96px_1fr] gap-x-3 gap-y-1 ${
        alignTop ? "items-start" : "items-center"
      }`}
    >
      <Label className={alignTop ? "pt-2" : undefined}>{label}</Label>
      <div className="min-w-0">
        {children}
        {error ? <p className="mt-1 text-xs text-state-error">{error}</p> : null}
      </div>
    </div>
  );
}

function emptyValues(): UserFormValues {
  return {
    username: "",
    display_name: "",
    email: "",
    password: "",
    role: "user",
    disabled: false,
  };
}

function valuesFromUser(user: User): UserFormValues {
  return {
    username: user.username,
    display_name: user.display_name ?? "",
    email: user.email ?? "",
    password: "",
    role: user.role,
    disabled: !user.is_active,
  };
}
