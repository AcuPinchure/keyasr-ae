import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useAuth } from "@/features/auth/useAuth";
import { isApiError } from "@/lib/api/client";
import * as openrouterKeyApi from "@/lib/api/openrouterKey";
import { queryKeys } from "@/lib/api/queryKeys";
import { formatUsd, usdToNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

/** 剩餘低於上限 10% 轉警示色。 */
const WARNING_RATIO = 0.1;

type State = "limited" | "unlimited" | "missing" | "invalid" | "unavailable";
type Tone = "ok" | "warning" | "error" | "neutral";

/**
 * Header 的 OpenRouter key 狀態指示器。
 *
 * 轉檔花的是使用者自己的 OpenRouter 額度，所以剩餘金額放在 header 常駐。
 * 未設定 key 時從 `/auth/me` 就知道了，不必（也不該）去問 status。
 */
export function KeyStatusIndicator() {
  const { t } = useTranslation();
  const { user, isAuthenticated } = useAuth();
  const navigate = useNavigate();

  const configured = user?.openrouter_key.configured ?? false;

  const { data, error } = useQuery({
    queryKey: queryKeys.openrouterKey.status(),
    queryFn: ({ signal }) => openrouterKeyApi.status({ signal }),
    enabled: isAuthenticated && configured,
    staleTime: 60_000,
    retry: false,
  });

  if (!isAuthenticated || !user) return null;

  let state: State;
  if (!configured) state = "missing";
  else if (data) state = data.limit_usd === null ? "unlimited" : "limited";
  else if (error) {
    const code = isApiError(error) ? error.code : "";
    state =
      code === "openrouter_key_invalid"
        ? "invalid"
        : code === "openrouter_key_missing"
          ? "missing"
          : "unavailable";
  } else return null;

  const limit = usdToNumber(data?.limit_usd);
  const remaining = usdToNumber(data?.limit_remaining_usd);

  let tone: Tone = "ok";
  if (state === "missing") tone = "warning";
  else if (state === "invalid") tone = "error";
  else if (state === "unavailable") tone = "neutral";
  else if (state === "limited" && limit !== null && remaining !== null) {
    if (remaining < 0) tone = "error";
    else if (limit > 0 && remaining < limit * WARNING_RATIO) tone = "warning";
  }

  const dotColour =
    tone === "error"
      ? "bg-state-error"
      : tone === "warning"
        ? "bg-state-warning"
        : tone === "neutral"
          ? "bg-text-disabled"
          : "bg-state-success";

  const label =
    state === "limited"
      ? t("header.keyRemaining", { amount: formatUsd(data?.limit_remaining_usd) })
      : t(`header.key.${state}`);

  const button = (
    <button
      type="button"
      data-testid="key-status"
      data-state={state}
      onClick={() => void navigate("/settings?tab=openrouter")}
      className={cn(
        "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-sm transition-colors",
        "hover:bg-border-button focus-visible:bg-border-button",
        "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
        tone === "error"
          ? "text-state-error"
          : tone === "warning"
            ? "text-state-warning"
            : "text-text-secondary hover:text-text-primary",
      )}
    >
      <span className={cn("size-1.5 rounded-full", dotColour)} aria-hidden />
      <span className="tabular-nums">{label}</span>
    </button>
  );

  if (!data) return button;

  return (
    <Tooltip delayDuration={200}>
      <TooltipTrigger asChild>{button}</TooltipTrigger>
      <TooltipContent align="end">
        <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-1 tabular-nums">
          <dt className="text-text-secondary">{t("header.keyTooltip.total")}</dt>
          <dd className="text-end">{formatUsd(data.usage_usd)}</dd>
          <dt className="text-text-secondary">{t("header.keyTooltip.today")}</dt>
          <dd className="text-end">{formatUsd(data.usage_daily_usd)}</dd>
          <dt className="text-text-secondary">{t("header.keyTooltip.month")}</dt>
          <dd className="text-end">{formatUsd(data.usage_monthly_usd)}</dd>
          <dt className="text-text-secondary">{t("header.keyTooltip.limit")}</dt>
          <dd className="text-end">
            {data.limit_usd === null ? t("common.unlimited") : formatUsd(data.limit_usd)}
          </dd>
          {data.limit_reset ? (
            <>
              <dt className="text-text-secondary">{t("header.keyTooltip.reset")}</dt>
              <dd className="text-end">
                {t(`common.limitReset.${data.limit_reset}`, { defaultValue: data.limit_reset })}
              </dd>
            </>
          ) : null}
        </dl>
      </TooltipContent>
    </Tooltip>
  );
}
