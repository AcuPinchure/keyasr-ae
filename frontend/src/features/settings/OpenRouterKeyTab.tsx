import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/features/auth/useAuth";
import { describeError } from "@/lib/message";
import * as openrouterKeyApi from "@/lib/api/openrouterKey";
import { queryKeys } from "@/lib/api/queryKeys";
import { formatUsd } from "@/lib/format";
import { message } from "@/lib/message";

const KEYS_URL = "https://openrouter.ai/settings/keys";

/**
 * OpenRouter key 設定。金鑰只存在於輸入框的 state 與 PUT 請求內文；
 * 儲存後畫面上只顯示後端回的遮罩 hint，完整金鑰不會再被顯示。
 */
export function OpenRouterKeyTab() {
  const { t } = useTranslation();
  const { refresh } = useAuth();
  const queryClient = useQueryClient();

  const [draft, setDraft] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const keyQuery = useQuery({
    queryKey: queryKeys.openrouterKey.mine(),
    queryFn: ({ signal }) => openrouterKeyApi.get({ signal }),
  });
  const configured = keyQuery.data?.configured ?? false;

  const statusQuery = useQuery({
    queryKey: queryKeys.openrouterKey.status(),
    queryFn: ({ signal }) => openrouterKeyApi.status({ signal }),
    enabled: configured,
    staleTime: 60_000,
    retry: false,
  });

  async function afterChange() {
    await refresh();
    await queryClient.invalidateQueries({ queryKey: queryKeys.auth.all });
    await queryClient.invalidateQueries({ queryKey: queryKeys.openrouterKey.all });
  }

  const save = useMutation({
    mutationFn: (key: string) => openrouterKeyApi.set(key),
    onSuccess: async (saved) => {
      queryClient.setQueryData(queryKeys.openrouterKey.mine(), saved);
      setDraft("");
      setReplacing(false);
      setFormError(null);
      message.success(t("settings.key.saved"));
      await afterChange();
    },
    onError: (e) => setFormError(describeError(e, t("settings.key.saveFailed"))),
  });

  const remove = useMutation({
    mutationFn: () => openrouterKeyApi.remove(),
    onSuccess: async () => {
      setConfirmRemove(false);
      message.success(t("settings.key.removed"));
      await afterChange();
    },
    onError: (e) => {
      setConfirmRemove(false);
      message.fromError(e);
    },
  });

  if (keyQuery.isLoading) {
    return (
      <div data-testid="openrouter-key-skeleton" className="flex flex-col gap-3">
        <Skeleton className="h-5 w-64" />
        <Skeleton className="h-8 w-full max-w-[420px]" />
      </div>
    );
  }

  const showForm = !configured || replacing;

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const key = draft.trim();
    if (!key) {
      setFormError(t("settings.key.required"));
      return;
    }
    setFormError(null);
    save.mutate(key);
  }

  const status = statusQuery.data;

  return (
    <div className="flex flex-col gap-5" data-testid="openrouter-key-tab">
      {configured ? (
        <section className="flex flex-col gap-3" data-testid="openrouter-key-current">
          <dl className="grid grid-cols-[120px_1fr] gap-x-3 gap-y-2 text-sm tabular-nums">
            <dt className="text-text-secondary">{t("settings.key.current")}</dt>
            <dd data-testid="openrouter-key-hint">{keyQuery.data?.hint ?? "—"}</dd>
            {status ? (
              <>
                <dt className="text-text-secondary">{t("settings.key.label")}</dt>
                <dd>{status.label ?? "—"}</dd>
                <dt className="text-text-secondary">{t("settings.key.limit")}</dt>
                <dd>
                  {status.limit_usd === null
                    ? t("common.unlimited")
                    : formatUsd(status.limit_usd)}
                </dd>
                {status.limit_usd !== null ? (
                  <>
                    <dt className="text-text-secondary">{t("settings.key.remaining")}</dt>
                    <dd>{formatUsd(status.limit_remaining_usd)}</dd>
                  </>
                ) : null}
                {status.limit_reset ? (
                  <>
                    <dt className="text-text-secondary">{t("settings.key.reset")}</dt>
                    <dd>
                      {t(`common.limitReset.${status.limit_reset}`, {
                        defaultValue: status.limit_reset,
                      })}
                    </dd>
                  </>
                ) : null}
                <dt className="text-text-secondary">{t("settings.key.usage")}</dt>
                <dd>
                  {t("settings.key.usageDetail", {
                    total: formatUsd(status.usage_usd),
                    today: formatUsd(status.usage_daily_usd),
                    week: formatUsd(status.usage_weekly_usd),
                    month: formatUsd(status.usage_monthly_usd),
                  })}
                </dd>
              </>
            ) : null}
          </dl>
          {statusQuery.isError ? (
            <p className="text-sm text-state-warning">
              {describeError(statusQuery.error, t("settings.key.statusFailed"))}
            </p>
          ) : null}

          {!replacing ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="secondary"
                data-testid="openrouter-key-replace"
                onClick={() => setReplacing(true)}
              >
                {t("settings.key.replace")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                data-testid="openrouter-key-remove"
                onClick={() => setConfirmRemove(true)}
              >
                {t("settings.key.remove")}
              </Button>
            </div>
          ) : null}
        </section>
      ) : (
        <p className="text-sm text-text-secondary">
          {t("settings.key.intro")}{" "}
          <a
            href={KEYS_URL}
            target="_blank"
            rel="noreferrer"
            className="text-accent-primary underline"
          >
            openrouter.ai/settings/keys
          </a>
        </p>
      )}

      {showForm ? (
        <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
          <label htmlFor="openrouter-key-input" className="text-sm text-text-secondary">
            {t("settings.key.inputLabel")}
          </label>
          <div className="flex items-center gap-2">
            <Input
              id="openrouter-key-input"
              type="password"
              autoComplete="off"
              revealable={false}
              spellCheck={false}
              className="max-w-[420px]"
              placeholder="sk-or-v1-…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              aria-invalid={formError ? true : undefined}
            />
            {replacing ? (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setReplacing(false);
                  setDraft("");
                  setFormError(null);
                }}
              >
                {t("common.cancel")}
              </Button>
            ) : null}
            <Button type="submit" data-testid="openrouter-key-save" loading={save.isPending}>
              {t("common.save")}
            </Button>
          </div>
          {formError ? (
            <p role="alert" data-testid="openrouter-key-error" className="text-sm text-state-error">
              {formError}
            </p>
          ) : null}
        </form>
      ) : null}

      <AlertDialog open={confirmRemove} onOpenChange={setConfirmRemove}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("settings.key.removeConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("settings.key.removeConfirmBody")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault();
                remove.mutate();
              }}
            >
              {t("settings.key.remove")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
