import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { pageItems } from "./jobsListParams";

export interface JobsPaginationProps {
  page: number;
  totalPages: number;
  onChange: (page: number) => void;
}

/** LAYOUT §5.3 的分頁列：‹ 1 2 3 … 7 ›。 */
export function JobsPagination({ page, totalPages, onChange }: JobsPaginationProps) {
  const { t } = useTranslation();
  if (totalPages <= 1) return null;

  return (
    <nav
      className="flex items-center justify-end gap-1 text-sm"
      data-testid="jobs-pagination"
      aria-label={t("jobs.pagination")}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("jobs.prevPage")}
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeft aria-hidden />
      </Button>

      {pageItems(page, totalPages).map((item, index) =>
        item === "ellipsis" ? (
          <span key={`ellipsis-${index}`} className="px-1 text-text-secondary">
            …
          </span>
        ) : (
          <Button
            key={item}
            variant={item === page ? "secondary" : "ghost"}
            size="sm"
            className={cn("min-w-7 tabular-nums", item === page && "text-text-primary")}
            aria-current={item === page ? "page" : undefined}
            aria-label={t("jobs.page", { page: item })}
            onClick={() => onChange(item)}
          >
            {item}
          </Button>
        ),
      )}

      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={t("jobs.nextPage")}
        disabled={page >= totalPages}
        onClick={() => onChange(page + 1)}
      >
        <ChevronRight aria-hidden />
      </Button>
    </nav>
  );
}
