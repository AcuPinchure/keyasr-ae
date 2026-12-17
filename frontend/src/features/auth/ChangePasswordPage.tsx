import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { z } from "zod";

import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import * as authApi from "@/lib/api/auth";
import { isApiError } from "@/lib/api/client";
import { message } from "@/lib/message";

import { AuthCardLayout } from "./AuthCardLayout";
import { useAuth } from "./useAuth";

const MIN_PASSWORD_LENGTH = 12;

const schema = z
  .object({
    current_password: z.string().min(1),
    new_password: z.string().min(MIN_PASSWORD_LENGTH, "minLength"),
    confirm_password: z.string().min(1),
  })
  .refine((v) => v.new_password === v.confirm_password, {
    path: ["confirm_password"],
    message: "mismatch",
  })
  .refine((v) => v.new_password !== v.current_password, {
    path: ["new_password"],
    message: "sameAsCurrent",
  });

type FormValues = z.infer<typeof schema>;

/**
 * 強制改密碼（LAYOUT §5.2）。
 *
 * 說明文字的版本靠 `role === 'admin' && last_login_at === null` 判斷 —
 * `must_change_password` 本身無法區分「初始管理者」與「管理者重設了密碼」。
 */
export function ChangePasswordPage() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  const isInitialAdmin = user?.role === "admin" && user?.last_login_at === null;

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      current_password: "",
      new_password: "",
      confirm_password: "",
    },
  });

  async function onSubmit(values: FormValues) {
    setError(null);
    try {
      await authApi.changePassword({
        current_password: values.current_password,
        new_password: values.new_password,
      });
      message.success(t("changePassword.success"));
      // 後端已撤銷所有 session；清乾淨本地狀態再導向登入頁
      await logout().catch(() => undefined);
      void navigate("/login", { replace: true });
    } catch (e) {
      if (isApiError(e) && e.code === "invalid_credentials") {
        form.setError("current_password", {
          message: t("changePassword.errors.invalidCurrent"),
        });
        return;
      }
      setError(
        isApiError(e) ? e.message : t("errors.generic"),
      );
    }
  }

  const fieldError = (key: "current_password" | "new_password" | "confirm_password") => {
    const raw = form.formState.errors[key]?.message;
    if (!raw) return null;
    if (raw === "minLength") return t("changePassword.errors.minLength");
    if (raw === "mismatch") return t("changePassword.errors.mismatch");
    if (raw === "sameAsCurrent") return t("changePassword.errors.sameAsCurrent");
    if (raw === "Required" || raw === "") return t("auth.errors.required");
    return raw;
  };

  return (
    <AuthCardLayout width="w-[380px]">
      <h2 className="mb-2 text-lg font-semibold tracking-tight">
        {t("changePassword.title")}
      </h2>
      <p className="mb-6 text-sm text-text-secondary">
        {isInitialAdmin
          ? t("changePassword.initialAdminHint")
          : t("changePassword.adminResetHint")}
      </p>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormField
            control={form.control}
            name="current_password"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("changePassword.currentPassword")}</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="current-password" {...field} />
                </FormControl>
                <FormMessage>{fieldError("current_password")}</FormMessage>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="new_password"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("changePassword.newPassword")}</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <FormMessage>{fieldError("new_password")}</FormMessage>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="confirm_password"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("changePassword.confirmPassword")}</FormLabel>
                <FormControl>
                  <Input type="password" autoComplete="new-password" {...field} />
                </FormControl>
                <FormMessage>{fieldError("confirm_password")}</FormMessage>
              </FormItem>
            )}
          />

          {error ? (
            <p role="alert" className="text-sm text-state-error">
              {error}
            </p>
          ) : null}

          <Button
            type="submit"
            size="lg"
            block
            loading={form.formState.isSubmitting}
          >
            {t("changePassword.submit")}
          </Button>
        </form>
      </Form>
    </AuthCardLayout>
  );
}
