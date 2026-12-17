import type { ListJobsQuery } from "@/lib/api/jobs";
import type { Order } from "@/lib/api/schemas";

/**
 * 列表頁的篩選條件 ⇄ URL query string（LAYOUT §5.3）。
 *
 * 所有條件都同步到網址，讓網址可分享、瀏覽器上一頁可以回到上一組條件。
 * 這個模組是純函式，沒有 React 相依，方便單獨測試。
 */

export const PAGE_SIZE = 20;

/** `GET /jobs` 允許的排序欄位（API.md §6.1）。 */
export const JOB_SORT_FIELDS = [
  "created_at",
  "title",
  "duration_ms",
  "actual_cost_usd",
] as const;
export type JobSortField = (typeof JOB_SORT_FIELDS)[number];

export const JOB_ORDERS = ["asc", "desc"] as const;

/** 搜尋最少 2 個字元才送出，否則後端回 422（API.md §1.2）。 */
export const MIN_SEARCH_LENGTH = 2;

export const DEFAULT_SORT: JobSortField = "created_at";
export const DEFAULT_ORDER: Order = "desc";

export interface JobsListFilters {
  q: string;
  /** 可複選；對應可重複出現的 `?status=` 參數。 */
  statuses: string[];
  sort: JobSortField;
  order: Order;
  page: number;
}

export const EMPTY_FILTERS: JobsListFilters = {
  q: "",
  statuses: [],
  sort: DEFAULT_SORT,
  order: DEFAULT_ORDER,
  page: 1,
};

function isSortField(value: string): value is JobSortField {
  return (JOB_SORT_FIELDS as readonly string[]).includes(value);
}

function isOrder(value: string): value is Order {
  return (JOB_ORDERS as readonly string[]).includes(value);
}

/** URL → 篩選條件。無法解析的值一律退回預設，不丟錯。 */
export function parseJobsFilters(params: URLSearchParams): JobsListFilters {
  const sortRaw = params.get("sort") ?? "";
  const orderRaw = params.get("order") ?? "";
  const pageRaw = Number(params.get("page") ?? "1");

  return {
    q: params.get("q") ?? "",
    statuses: params.getAll("status").filter(Boolean),
    sort: isSortField(sortRaw) ? sortRaw : DEFAULT_SORT,
    order: isOrder(orderRaw) ? orderRaw : DEFAULT_ORDER,
    page: Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1,
  };
}

/** 篩選條件 → URL。預設值不寫進網址，避免一進站就是一串參數。 */
export function jobsFiltersToParams(filters: JobsListFilters): URLSearchParams {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  for (const status of filters.statuses) params.append("status", status);
  if (filters.sort !== DEFAULT_SORT) params.set("sort", filters.sort);
  if (filters.order !== DEFAULT_ORDER) params.set("order", filters.order);
  if (filters.page > 1) params.set("page", String(filters.page));
  return params;
}

/** 篩選條件 → `GET /jobs` 的 query（API.md §6.1）。 */
export function toListQuery(filters: JobsListFilters): ListJobsQuery {
  const query: ListJobsQuery = {
    page: filters.page,
    page_size: PAGE_SIZE,
    sort: filters.sort,
    order: filters.order,
  };
  // 少於 2 個字元就不送，否則後端回 422
  if (filters.q.length >= MIN_SEARCH_LENGTH) query.q = filters.q;
  if (filters.statuses.length > 0) query.status = [...filters.statuses].sort();
  return query;
}

/**
 * 是否有任何「縮小結果」的條件。
 * 決定空狀態要顯示 CTA 還是「找不到符合的項目」，也決定首次載入是否畫骨架。
 * 排序不算 — 換排序不會讓結果變空。
 */
export function hasAnyFilter(filters: JobsListFilters): boolean {
  return (
    filters.q.length > 0 ||
    filters.statuses.length > 0 ||
    filters.page > 1
  );
}

export function totalPages(total: number, pageSize: number = PAGE_SIZE): number {
  if (total <= 0) return 1;
  return Math.max(1, Math.ceil(total / pageSize));
}

export type PageItem = number | "ellipsis";

/**
 * 分頁列的頁碼（首頁、末頁、當前頁左右各一，其餘以 … 收合）。
 * 例：`pageItems(5, 9)` → `[1, "ellipsis", 4, 5, 6, "ellipsis", 9]`
 */
export function pageItems(current: number, total: number): PageItem[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);

  const pages = new Set<number>([1, total, current]);
  if (current - 1 > 1) pages.add(current - 1);
  if (current + 1 < total) pages.add(current + 1);

  const sorted = [...pages].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);

  const items: PageItem[] = [];
  let previous = 0;
  for (const page of sorted) {
    if (previous && page - previous > 1) items.push("ellipsis");
    items.push(page);
    previous = page;
  }
  return items;
}
