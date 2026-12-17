import { useCallback, useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { Plus } from "lucide-react";

import { EmptyState } from "@/components/shared/EmptyState";
import { ListFilterBar } from "@/components/shared/ListFilterBar";
import { ListPageSkeleton } from "@/components/shared/ListPageSkeleton";
import { BlockingOverlay } from "@/components/shared/Spinner";
import { Button, buttonVariants } from "@/components/ui/button";
import { useAuth } from "@/features/auth/useAuth";
import { api, queryKeys } from "@/lib/api";
import { pickActiveIds, useJobsStatusPolling } from "@/lib/polling";
import { cn } from "@/lib/utils";

import { JobsFilters } from "./JobsFilters";
import { JobsPagination } from "./JobsPagination";
import { JobsCardList, JobsTable } from "./JobsTable";
import {
  EMPTY_FILTERS,
  hasAnyFilter,
  jobsFiltersToParams,
  parseJobsFilters,
  PAGE_SIZE,
  toListQuery,
  totalPages,
  type JobsListFilters,
} from "./jobsListParams";
import { useJobActions } from "./useJobActions";

/** 骨架的欄寬，對齊真實表格（標題 / 狀態 / 時長 / 語者 / 成本 / 建立時間 / ⋯）。 */
const SKELETON_COLUMNS = [
  "w-[26%]",
  "w-[75px]",
  "w-[8%]",
  "w-[5%]",
  "w-[8%]",
  "w-[12%]",
  "w-[28px]",
];

/**
 * 轉檔工作列表 `/`（LAYOUT §5.3）。
 *
 * §7.5 的 article / header / footer 三段式；所有篩選條件同步到 URL query string；
 * 未完成的列以 `GET /jobs/status` 批次輪詢（LAYOUT §8）。
 */
export function JobsListPage() {
  const { t } = useTranslation();
  const { user, isAdmin } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const filters = useMemo(() => parseJobsFilters(searchParams), [searchParams]);
  const listQuery = useMemo(() => toListQuery(filters), [filters]);
  const filtered = hasAnyFilter(filters);

  const updateFilters = useCallback(
    (patch: Partial<JobsListFilters>) => {
      setSearchParams(jobsFiltersToParams({ ...filters, ...patch }), {
        replace: false,
      });
    },
    [filters, setSearchParams],
  );

  const clearFilters = useCallback(() => {
    setSearchParams(jobsFiltersToParams({ ...EMPTY_FILTERS, sort: filters.sort, order: filters.order }));
  }, [filters.order, filters.sort, setSearchParams]);

  const { data, isLoading, isError, isPlaceholderData, refetch } = useQuery({
    queryKey: queryKeys.jobs.list(listQuery),
    queryFn: ({ signal }) => api.jobs.list(listQuery, { signal }),
    // 換頁 / 換條件時保留舊資料，避免內容閃成空白（LAYOUT §7）
    placeholderData: keepPreviousData,
  });

  const items = data?.items ?? [];

  // 只對未完成的列輪詢；全部完成時請求歸零（LAYOUT §8）
  useJobsStatusPolling(pickActiveIds(items));

  const actions = useJobActions();

  // 首次載入畫骨架，不是 spinner、不是空狀態（DESIGN-SYSTEM §8.11 / §15）
  if (isLoading && items.length === 0 && !filtered) {
    return <ListPageSkeleton rows={8} columnWidths={SKELETON_COLUMNS} />;
  }

  const pages = totalPages(data?.total ?? 0, data?.page_size ?? PAGE_SIZE);

  return (
    <article className="size-full flex flex-col" data-testid="jobs-list">
      <header className="px-5 pt-8 mb-4">
        <ListFilterBar
          title={t("jobs.title")}
          data-testid="jobs-filter-bar"
          action={
            // 這個畫面唯一的 gradient primary（DESIGN-SYSTEM §15）
            <Link
              to="/jobs/new"
              data-testid="jobs-new-button"
              className={cn(buttonVariants({ variant: "default" }))}
            >
              <Plus aria-hidden />
              {t("jobs.newJob")}
            </Link>
          }
        >
          <JobsFilters filters={filters} onChange={updateFilters} />
        </ListFilterBar>
      </header>

      <div className="relative flex-1 overflow-auto px-5 scrollbar-auto">
        {isError && items.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16">
            <p className="text-sm text-text-secondary">{t("errors.pageLoadFailed")}</p>
            <Button variant="outline" onClick={() => void refetch()}>
              {t("common.reload")}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex justify-center py-16">
            {filtered ? (
              <EmptyState
                variant="filtered"
                data-testid="jobs-empty-filtered"
                title={t("jobs.emptySearch")}
                action={
                  <Button variant="ghost" size="sm" onClick={clearFilters}>
                    {t("jobs.clearFilters")}
                  </Button>
                }
              />
            ) : (
              <EmptyState
                variant="cta"
                data-testid="jobs-empty"
                title={t("jobs.empty")}
                action={
                  <Link
                    to="/jobs/new"
                    className={cn(buttonVariants({ variant: "outline" }))}
                  >
                    <Plus aria-hidden />
                    {t("jobs.newJob")}
                  </Link>
                }
              />
            )}
          </div>
        ) : (
          <>
            <JobsTable
              jobs={items}
              actions={actions}
              currentUserId={user?.id ?? null}
              isAdmin={isAdmin}
            />
            <JobsCardList jobs={items} />
          </>
        )}

        {/* 換頁 / 換條件時疊在舊資料上，不讓表格閃成空白（LAYOUT §7） */}
        {isPlaceholderData ? <BlockingOverlay label={t("common.loading")} /> : null}
      </div>

      <footer className="px-5 py-4">
        <JobsPagination
          page={filters.page}
          totalPages={pages}
          onChange={(page) => updateFilters({ page })}
        />
      </footer>
    </article>
  );
}

export default JobsListPage;
