import { describe, expect, it } from "vitest";

import {
  EMPTY_FILTERS,
  hasAnyFilter,
  jobsFiltersToParams,
  pageItems,
  parseJobsFilters,
  toListQuery,
  totalPages,
} from "./jobsListParams";

describe("parseJobsFilters", () => {
  it("讀出可重複的 status 與其他條件", () => {
    const params = new URLSearchParams(
      "q=會議&status=queued&status=processing&sort=title&order=asc&page=3",
    );
    expect(parseJobsFilters(params)).toEqual({
      q: "會議",
      statuses: ["queued", "processing"],
      sort: "title",
      order: "asc",
      page: 3,
    });
  });

  it("舊網址裡的 owner_id 直接忽略，也不會寫回網址", () => {
    const parsed = parseJobsFilters(new URLSearchParams("owner_id=u1&owner=x"));
    expect(parsed).toEqual(EMPTY_FILTERS);
    expect(parsed).not.toHaveProperty("ownerId");
    expect(jobsFiltersToParams(parsed).toString()).toBe("");
    expect(toListQuery(parsed)).not.toHaveProperty("owner_id");
  });

  it("無法解析的值退回預設，不丟錯", () => {
    const params = new URLSearchParams("sort=nope&order=sideways&page=-4");
    expect(parseJobsFilters(params)).toEqual(EMPTY_FILTERS);
  });
});

describe("jobsFiltersToParams", () => {
  it("預設值不寫進網址", () => {
    expect(jobsFiltersToParams(EMPTY_FILTERS).toString()).toBe("");
  });

  it("往返一致", () => {
    const filters = {
      q: "會議",
      statuses: ["failed", "succeeded"],
      sort: "duration_ms" as const,
      order: "asc" as const,
      page: 2,
    };
    expect(parseJobsFilters(jobsFiltersToParams(filters))).toEqual(filters);
  });
});

describe("toListQuery", () => {
  it("少於 2 個字元的搜尋不送出（API.md §1.2）", () => {
    expect(toListQuery({ ...EMPTY_FILTERS, q: "會" }).q).toBeUndefined();
    expect(toListQuery({ ...EMPTY_FILTERS, q: "會議" }).q).toBe("會議");
  });

  it("status 以陣列送出（可重複的 query 參數）", () => {
    expect(toListQuery({ ...EMPTY_FILTERS, statuses: ["queued"] }).status).toEqual([
      "queued",
    ]);
    expect(toListQuery(EMPTY_FILTERS).status).toBeUndefined();
  });
});

describe("hasAnyFilter", () => {
  it("排序不算縮小結果的條件", () => {
    expect(hasAnyFilter(EMPTY_FILTERS)).toBe(false);
    expect(hasAnyFilter({ ...EMPTY_FILTERS, sort: "title" })).toBe(false);
    expect(hasAnyFilter({ ...EMPTY_FILTERS, q: "會議" })).toBe(true);
    expect(hasAnyFilter({ ...EMPTY_FILTERS, page: 2 })).toBe(true);
  });
});

describe("pageItems", () => {
  it("七頁以內全部列出", () => {
    expect(pageItems(1, 5)).toEqual([1, 2, 3, 4, 5]);
  });

  it("超過七頁以 … 收合", () => {
    expect(pageItems(5, 9)).toEqual([1, "ellipsis", 4, 5, 6, "ellipsis", 9]);
    expect(pageItems(1, 9)).toEqual([1, 2, "ellipsis", 9]);
    expect(pageItems(9, 9)).toEqual([1, "ellipsis", 8, 9]);
  });
});

describe("totalPages", () => {
  it("沒有資料時仍是一頁", () => {
    expect(totalPages(0)).toBe(1);
    expect(totalPages(21)).toBe(2);
    expect(totalPages(40)).toBe(2);
  });
});
