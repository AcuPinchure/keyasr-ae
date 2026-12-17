import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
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
import { useAuth } from "@/features/auth/useAuth";
import * as authApi from "@/lib/api/auth";
import { isApiError } from "@/lib/api/client";
import { message } from "@/lib/message";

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

/** 密碼分頁（LAYOUT §5.7）。成功後撤銷所有 session 並導向 /login。 */
export function PasswordTab() {
  const { t } = useTranslation();
  const { logout } = useAuth();
  const navigate = useNavigate();

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      current_password: "",
      new_password: "",
      confirm_password: "",
    },
  });

  async function onSubmit(values: FormValues) {
    try {
      await authApi.changePassword({
        current_password: values.current_password,
        new_password: values.new_password,
      });
      message.success(t("changePassword.success"));
      await logout().catch(() => undefined);
      void navigate("/login", { replace: true });
    } catch (e) {
      if (isApiError(e) && e.code === "invalid_credentials") {
        form.setError("current_password", {
          message: t("changePassword.errors.invalidCurrent"),
        });
        return;
      }
      message.fromError(e);
    }
  }

  const fieldError = (key: keyof FormValues) => {
    const raw = form.formState.errors[key]?.message;
    if (!raw) return null;
    if (raw === "minLength") return t("changePassword.errors.minLength");
    if (raw === "mismatch") return t("changePassword.errors.mismatch");
    if (raw === "sameAsCurrent") return t("changePassword.errors.sameAsCurrent");
    if (raw === "Required") return t("auth.errors.required");
    return raw;
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-5"
        noValidate
      >
        <FormField
          control={form.control}
          name="current_password"
          render={({ field }) => (
            <FormItem className="grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-1 space-y-0">
              <FormLabel required>{t("changePassword.currentPassword")}</FormLabel>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="current-password"
                  className="max-w-[320px]"
                  {...field}
                />
              </FormControl>
              <span aria-hidden />
              <FormMessage>{fieldError("current_password")}</FormMessage>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="new_password"
          render={({ field }) => (
            <FormItem className="grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-1 space-y-0">
              <FormLabel required>{t("changePassword.newPassword")}</FormLabel>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="new-password"
                  className="max-w-[320px]"
                  {...field}
                />
              </FormControl>
              <span aria-hidden />
              <FormMessage>{fieldError("new_password")}</FormMessage>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="confirm_password"
          render={({ field }) => (
            <FormItem className="grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-1 space-y-0">
              <FormLabel required>{t("changePassword.confirmPassword")}</FormLabel>
              <FormControl>
                <Input
                  type="password"
                  autoComplete="new-password"
                  className="max-w-[320px]"
                  {...field}
                />
              </FormControl>
              <span aria-hidden />
              <FormMessage>{fieldError("confirm_password")}</FormMessage>
            </FormItem>
          )}
        />

        <div className="flex justify-end">
          <Button
            type="submit"
            data-testid="settings-submit"
            loading={form.formState.isSubmitting}
          >
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Form>
  );
}
