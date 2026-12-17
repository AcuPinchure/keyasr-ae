import { useEffect } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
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
import { queryKeys } from "@/lib/api/queryKeys";
import { message } from "@/lib/message";

const schema = z.object({
  display_name: z.string().trim().min(1, "displayNameRequired"),
  email: z
    .string()
    .trim()
    .email("invalidEmail")
    .or(z.literal(""))
    .optional(),
});

type FormValues = z.infer<typeof schema>;

/** 個人資料（LAYOUT §5.7）。 */
export function ProfileTab() {
  const { t } = useTranslation();
  const { user, refresh } = useAuth();
  const queryClient = useQueryClient();

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      display_name: user?.display_name ?? "",
      email: user?.email ?? "",
    },
  });

  useEffect(() => {
    if (!user) return;
    form.reset({
      display_name: user.display_name ?? "",
      email: user.email ?? "",
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.display_name, user?.email]);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      authApi.updateMe({
        display_name: values.display_name,
        email: values.email ? values.email : null,
      }),
    onSuccess: async () => {
      message.success(t("settings.profileSaved"));
      await refresh();
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.all });
    },
    onError: (e) => message.fromError(e),
  });

  const fieldError = (key: keyof FormValues) => {
    const raw = form.formState.errors[key]?.message;
    if (!raw) return null;
    if (raw === "displayNameRequired") return t("settings.errors.displayNameRequired");
    if (raw === "invalidEmail") return t("settings.errors.invalidEmail");
    return raw;
  };

  return (
    <div className="flex flex-col gap-7">
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
          className="flex flex-col gap-5"
          noValidate
        >
          <div className="grid grid-cols-[96px_1fr] items-center gap-3">
            <span className="text-sm text-text-secondary">
              {t("settings.username")}
            </span>
            <p className="text-sm">
              {user?.username}{" "}
              <span className="text-text-secondary">{t("common.readonly")}</span>
            </p>
          </div>

          <FormField
            control={form.control}
            name="display_name"
            render={({ field }) => (
              <FormItem className="grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-1 space-y-0">
                <FormLabel required>{t("settings.displayName")}</FormLabel>
                <FormControl>
                  <Input className="max-w-[320px]" {...field} />
                </FormControl>
                <span aria-hidden />
                <FormMessage>{fieldError("display_name")}</FormMessage>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="email"
            render={({ field }) => (
              <FormItem className="grid grid-cols-[96px_1fr] items-center gap-x-3 gap-y-1 space-y-0">
                <FormLabel>{t("settings.email")}</FormLabel>
                <FormControl>
                  <Input
                    type="email"
                    className="max-w-[320px]"
                    placeholder={t("settings.emailPlaceholder")}
                    {...field}
                    value={field.value ?? ""}
                  />
                </FormControl>
                <span aria-hidden />
                <FormMessage>{fieldError("email")}</FormMessage>
              </FormItem>
            )}
          />

          <div className="flex justify-end">
            <Button
              type="submit"
              data-testid="settings-submit"
              loading={mutation.isPending}
            >
              {t("common.save")}
            </Button>
          </div>
        </form>
      </Form>
    </div>
  );
}
