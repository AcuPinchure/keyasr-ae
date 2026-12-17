import { useTranslation } from "react-i18next";
import { Link } from "react-router";

import { Logo } from "@/components/shared/Logo";
import { cn } from "@/lib/utils";

import { LanguagePicker } from "./LanguagePicker";
import { NavPills } from "./NavPills";
import { KeyStatusIndicator } from "./KeyStatusIndicator";
import { UserMenu } from "./UserMenu";

/**
 * DESIGN-SYSTEM §7.2 / LAYOUT §4.1 — 三軌 grid，
 * 中間群組因此對齊**視窗**中線而非剩餘空間中線。
 */
export function Header({ className }: { className?: string }) {
  const { t } = useTranslation();

  return (
    <header
      className={cn(
        "grid grid-cols-[1fr_auto_1fr] items-center gap-8",
        "border-b-0.5 border-border-button bg-bg-base",
        className,
      )}
    >
      <div className="inline-flex items-center gap-2">
        <Link
          to="/"
          aria-label={t("app.name")}
          className="rounded focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary"
        >
          <Logo />
        </Link>
        <span data-testid="version-indicator" className="text-xs text-text-secondary">
          {t("app.version")}
        </span>
      </div>

      <NavPills />

      <div className="flex items-center justify-end gap-4">
        <KeyStatusIndicator />
        <LanguagePicker />
        <UserMenu />
      </div>
    </header>
  );
}
