import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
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
import { isApiError } from "@/lib/api/client";

import { AuthCardLayout } from "./AuthCardLayout";
import { useAuth } from "./useAuth";

const schema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

type FormValues = z.infer<typeof schema>;

/**
 * 登入（LAYOUT §5.1）。
 *
 * 錯誤留在卡片內、按鈕上方，**不用 toast** — 登入失敗是表單層級的錯誤，
 * 訊息應該留在畫面上而不是 2.5 秒後消失。
 */
export function LoginPage() {
  const { t } = useTranslation();
  const { login, isAuthenticated, mustChangePassword } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [error, setError] = useState<string | null>(null);
  /** 429 時禁用送出鍵到這個時間點（epoch ms）。 */
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const timerRef = useRef<number | null>(null);

  const next = searchParams.get("next") || "/";

  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: { username: "", password: "" },
  });

  // 已經有 session 的人直接送走
  useEffect(() => {
    if (!isAuthenticated) return;
    void navigate(mustChangePassword ? "/change-password" : next, { replace: true });
  }, [isAuthenticated, mustChangePassword, navigate, next]);

  // 429 倒數
  useEffect(() => {
    if (lockedUntil === null) return;
    timerRef.current = window.setInterval(() => setNow(Date.now()), 1000);
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, [lockedUntil]);

  const remainingSeconds =
    lockedUntil === null ? 0 : Math.max(0, Math.ceil((lockedUntil - now) / 1000));
  const isLocked = remainingSeconds > 0;

  useEffect(() => {
    if (lockedUntil !== null && remainingSeconds === 0) setLockedUntil(null);
  }, [lockedUntil, remainingSeconds]);

  async function onSubmit(values: FormValues) {
    setError(null);
    try {
      const me = await login(values.username, values.password);
      void navigate(me.must_change_password ? "/change-password" : next, {
        replace: true,
      });
    } catch (e) {
      setError(describeLoginError(e, t, setLockedUntil));
    }
  }

  const lockedMessage = isLocked
    ? remainingSeconds >= 60
      ? t("auth.errors.tooManyAttempts", {
          minutes: Math.ceil(remainingSeconds / 60),
        })
      : t("auth.errors.tooManyAttemptsSeconds", { seconds: remainingSeconds })
    : null;

  return (
    <AuthCardLayout data-testid="auth-form">
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex flex-col gap-4"
          noValidate
        >
          <FormField
            control={form.control}
            name="username"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("auth.username")}</FormLabel>
                <FormControl>
                  <Input
                    autoComplete="username"
                    autoFocus
                    data-testid="auth-username"
                    placeholder={t("auth.usernamePlaceholder")}
                    {...field}
                  />
                </FormControl>
                <FormMessage>
                  {form.formState.errors.username
                    ? t("auth.errors.required")
                    : null}
                </FormMessage>
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel required>{t("auth.password")}</FormLabel>
                <FormControl>
                  <Input
                    type="password"
                    autoComplete="current-password"
                    data-testid="auth-password"
                    placeholder={t("auth.passwordPlaceholder")}
                    {...field}
                  />
                </FormControl>
                <FormMessage>
                  {form.formState.errors.password
                    ? t("auth.errors.required")
                    : null}
                </FormMessage>
              </FormItem>
            )}
          />

          {lockedMessage || error ? (
            <p
              data-testid="auth-error"
              role="alert"
              className="text-sm text-state-error"
            >
              {lockedMessage ?? error}
            </p>
          ) : null}

          <Button
            type="submit"
            size="lg"
            block
            data-testid="auth-submit"
            loading={form.formState.isSubmitting}
            disabled={isLocked}
          >
            {t("auth.submit")}
          </Button>
        </form>
      </Form>
    </AuthCardLayout>
  );
}

type Translate = (key: string, options?: Record<string, unknown>) => string;

function describeLoginError(
  e: unknown,
  t: Translate,
  setLockedUntil: (value: number | null) => void,
): string {
  if (!isApiError(e)) return t("auth.errors.generic");

  switch (e.code) {
    // 不區分帳號是否存在，與後端行為一致（API.md §2.1）
    case "invalid_credentials":
      return t("auth.errors.invalidCredentials");
    case "account_disabled":
      return t("auth.errors.accountDisabled");
    case "too_many_attempts": {
      const seconds = e.retryAfter ?? 60;
      setLockedUntil(Date.now() + seconds * 1000);
      return seconds >= 60
        ? t("auth.errors.tooManyAttempts", { minutes: Math.ceil(seconds / 60) })
        : t("auth.errors.tooManyAttemptsSeconds", { seconds });
    }
    default:
      return e.message || t("auth.errors.generic");
  }
}
