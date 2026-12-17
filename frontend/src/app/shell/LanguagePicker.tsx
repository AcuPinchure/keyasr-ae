import { ChevronDown, Languages } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  changeLanguage,
  isSupportedLanguage,
  LANGUAGE_LABELS,
  SUPPORTED_LANGUAGES,
} from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Header 的語言下拉（DESIGN-SYSTEM §7.2、§12）。顯示各語言的自稱。 */
export function LanguagePicker() {
  const { i18n, t } = useTranslation();
  const current = isSupportedLanguage(i18n.language) ? i18n.language : "zh-TW";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          data-testid="language-picker"
          aria-label={t("header.language")}
          className="gap-1.5 px-2.5"
        >
          <Languages className="size-[1.15em] opacity-70" aria-hidden />
          {LANGUAGE_LABELS[current]}
          <ChevronDown className="size-[1em]" aria-hidden />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="min-w-[10rem]">
        {SUPPORTED_LANGUAGES.map((lang) => (
          <DropdownMenuItem
            key={lang}
            onSelect={() => changeLanguage(lang)}
            className={cn(lang === current && "text-text-primary")}
          >
            {LANGUAGE_LABELS[lang]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
