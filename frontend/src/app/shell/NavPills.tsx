import { BookText, FileAudio, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useLocation } from "react-router";

import { useAuth } from "@/features/auth/useAuth";
import { cn } from "@/lib/utils";

interface NavItem {
  path: string;
  labelKey: string;
  icon: LucideIcon;
  testId: string;
  adminOnly?: boolean;
}

const ITEMS: NavItem[] = [
  { path: "/", labelKey: "nav.jobs", icon: FileAudio, testId: "nav-jobs" },
  { path: "/dictionary", labelKey: "nav.dictionary", icon: BookText, testId: "nav-dictionary" },
  {
    path: "/admin/users",
    labelKey: "nav.users",
    icon: Users,
    testId: "nav-users",
    adminOnly: true,
  },
];

/**
 * DESIGN-SYSTEM §7.3 的 nav pill group，**靜態分支**。
 *
 * §7.3 明講「少於三個區段就不要做滑動指示器」— 本專案的項目仍少，
 * 因此直接把漸層畫在 active 連結上，省掉 CSS anchor positioning 的相容分支。
 * 管理者專屬項目對非管理者**不渲染**，不是渲染後禁用。
 */
export function NavPills() {
  const { t } = useTranslation();
  const { isAdmin } = useAuth();
  const location = useLocation();

  const items = ITEMS.filter((item) => !item.adminOnly || isAdmin);

  return (
    <nav>
      <ul className="relative flex items-center p-1 bg-bg-card rounded-full border-0.5 border-border-button">
        {items.map(({ path, labelKey, icon: Icon, testId }) => {
          const isActive =
            path === "/" ? location.pathname === "/" : location.pathname.startsWith(path);

          return (
            <li key={path} className="relative shrink-0">
              <Link
                to={path}
                data-testid={testId}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "h-10 px-6 text-base inline-flex items-center justify-center gap-2 whitespace-nowrap",
                  "rounded-full transition-all text-text-secondary",
                  "hover:text-text-primary focus-visible:text-text-primary",
                  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent-primary",
                  isActive &&
                    "!text-bg-base brand-gradient border-b-2 border-b-accent-primary hover:!text-bg-base focus-visible:!text-bg-base",
                )}
              >
                <Icon className="size-6 stroke-[1.5]" aria-hidden />
                <span>{t(labelKey)}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
