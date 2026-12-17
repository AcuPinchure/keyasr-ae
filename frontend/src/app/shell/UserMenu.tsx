import { LogOut, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAuth } from "@/features/auth/useAuth";
import { initialsOf } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Header 右側的使用者選單（LAYOUT §4.1）。 */
export function UserMenu() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  if (!user) return null;

  const displayName = user.display_name || user.username;

  async function onLogout() {
    await logout();
    void navigate("/login", { replace: true });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="user-menu"
          aria-label={t("header.userMenu")}
          className={cn(
            "ms-3 flex size-8 shrink-0 items-center justify-center rounded-full",
            "brand-gradient text-xs font-medium text-bg-base transition-opacity",
            "hover:opacity-90 focus-visible:opacity-90",
            "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
          )}
        >
          {initialsOf(displayName)}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="min-w-[12rem]">
        <div className="px-2 py-1.5">
          <p className="truncate text-sm text-text-primary">{displayName}</p>
          <p className="truncate text-xs text-text-secondary">{user.username}</p>
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void navigate("/settings")}>
          <Settings aria-hidden />
          {t("nav.settings")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void onLogout()}>
          <LogOut aria-hidden />
          {t("nav.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
