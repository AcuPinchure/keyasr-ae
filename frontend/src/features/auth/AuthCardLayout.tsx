import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Logo } from "@/components/shared/Logo";
import { Card } from "@/components/ui/card";
import {
  changeLanguage,
  isSupportedLanguage,
  LANGUAGE_LABELS,
  SUPPORTED_LANGUAGES,
} from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * 登入 / 改密碼共用的置中單卡版型（LAYOUT §5.1、§5.2）。不套 shell。
 * 語言切換器放在卡片下方 — 登入頁沒有 header，使用者可能需要先換語言才看得懂。
 */
export function AuthCardLayout({
  children,
  width = "w-[360px]",
  "data-testid": testId,
}: {
  children: ReactNode;
  width?: string;
  "data-testid"?: string;
}) {
  const { t } = useTranslation();

  return (
    <div className="size-full overflow-auto scrollbar-auto bg-bg-canvas">
      <div className="flex min-h-full items-center justify-center px-5 py-10">
        <div>
          <Card
            as="section"
            data-testid={testId}
            className={cn("max-w-full bg-bg-component px-6 py-8", width)}
          >
            <div className="mb-2 flex justify-center">
              <Logo />
            </div>
            <p className="mb-6 text-center text-xs text-text-secondary">
              {t("app.tagline")}
            </p>
            {children}
          </Card>

          <InlineLanguageSwitcher />
        </div>
      </div>
    </div>
  );
}

function InlineLanguageSwitcher() {
  const { i18n } = useTranslation();
  const current = isSupportedLanguage(i18n.language) ? i18n.language : "zh-TW";

  return (
    <div
      className="mt-3.5 flex items-center justify-center gap-2 text-xs text-text-secondary"
      data-testid="language-picker"
    >
      {SUPPORTED_LANGUAGES.map((lang, index) => (
        <span key={lang} className="flex items-center gap-2">
          {index > 0 ? <span aria-hidden>・</span> : null}
          <button
            type="button"
            onClick={() => changeLanguage(lang)}
            aria-current={lang === current ? "true" : undefined}
            className={cn(
              "rounded-xs px-1 transition-colors",
              "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
              lang === current
                ? "text-text-primary"
                : "text-text-secondary hover:text-text-primary",
            )}
          >
            {LANGUAGE_LABELS[lang]}
          </button>
        </span>
      ))}
    </div>
  );
}
