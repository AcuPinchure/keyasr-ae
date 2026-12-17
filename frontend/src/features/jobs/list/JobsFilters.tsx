import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronDown, ListFilter } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SearchInput } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { JOB_STATUSES } from "@/lib/api/jobs";
import type { Order } from "@/lib/api/schemas";

import {
  JOB_SORT_FIELDS,
  MIN_SEARCH_LENGTH,
  type JobSortField,
  type JobsListFilters,
} from "./jobsListParams";

export interface JobsFiltersProps {
  filters: JobsListFilters;
  onChange: (patch: Partial<JobsListFilters>) => void;
}

const SEARCH_DEBOUNCE_MS = 300;

const SORT_VALUES: Array<{ sort: JobSortField; order: Order }> = JOB_SORT_FIELDS.flatMap(
  (sort) => [
    { sort, order: "desc" as Order },
    { sort, order: "asc" as Order },
  ],
);

function sortValue(sort: JobSortField, order: Order): string {
  return `${sort}:${order}`;
}

/**
 * 列表頁的篩選群組（LAYOUT §5.3）：搜尋、狀態多選、排序。
 * 狀態與變更全部往上送，由頁面寫進 URL query string。
 */
export function JobsFilters({ filters, onChange }: JobsFiltersProps) {
  const { t } = useTranslation();

  const [searchText, setSearchText] = useState(filters.q);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 使用者正在打字時不要被 URL 同步回來的值蓋掉
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (dirtyRef.current) return;
    setSearchText(filters.q);
  }, [filters.q]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  function handleSearchChange(value: string) {
    setSearchText(value);
    dirtyRef.current = true;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      dirtyRef.current = false;
      // 少於 2 個字元視同沒有搜尋條件（API.md §1.2）
      const next = value.trim().length >= MIN_SEARCH_LENGTH ? value.trim() : "";
      if (next !== filters.q) onChange({ q: next, page: 1 });
    }, SEARCH_DEBOUNCE_MS);
  }

  function toggleStatus(status: string, checked: boolean) {
    const next = checked
      ? [...filters.statuses, status]
      : filters.statuses.filter((s) => s !== status);
    onChange({ statuses: next, page: 1 });
  }

  const showMinLengthHint =
    searchText.trim().length > 0 && searchText.trim().length < MIN_SEARCH_LENGTH;

  const statusLabel =
    filters.statuses.length > 0
      ? t("jobs.filterStatusCount", { count: filters.statuses.length })
      : t("jobs.filterStatus");

  return (
    <>
      <div className="relative">
        <SearchInput
          data-testid="jobs-search"
          aria-label={t("jobs.searchPlaceholder")}
          placeholder={t("jobs.searchPlaceholder")}
          value={searchText}
          onChange={(e) => handleSearchChange(e.target.value)}
          wrapperClassName="w-[220px]"
        />
        {showMinLengthHint ? (
          <p className="absolute left-0 top-9 text-xs text-text-secondary">
            {t("jobs.searchMinLength")}
          </p>
        ) : null}
      </div>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" data-testid="jobs-status-filter">
            <ListFilter aria-hidden />
            {statusLabel}
            <ChevronDown className="opacity-50" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-44">
          <DropdownMenuLabel>{t("jobs.filterStatus")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          {JOB_STATUSES.map((status) => (
            <DropdownMenuCheckboxItem
              key={status}
              checked={filters.statuses.includes(status)}
              onCheckedChange={(checked) => toggleStatus(status, checked === true)}
              onSelect={(e) => e.preventDefault()}
            >
              {t(`status.${status}`)}
            </DropdownMenuCheckboxItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <Select
        value={sortValue(filters.sort, filters.order)}
        onValueChange={(value) => {
          const [sort, order] = value.split(":") as [JobSortField, Order];
          onChange({ sort, order, page: 1 });
        }}
      >
        <SelectTrigger
          className="w-[180px]"
          aria-label={t("jobs.sort")}
          data-testid="jobs-sort"
        >
          <SelectValue placeholder={t("jobs.sort")} />
        </SelectTrigger>
        <SelectContent>
          {SORT_VALUES.map(({ sort, order }) => (
            <SelectItem key={sortValue(sort, order)} value={sortValue(sort, order)}>
              {t(`jobs.sortOptions.${sort}_${order}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </>
  );
}
