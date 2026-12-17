import { describe, expect, it } from "vitest";

import {
  ACTIVE_STATUSES,
  backoffInterval,
  isActiveStatus,
  MAX_BACKOFF_MS,
  pickActiveIds,
  pickChanged,
} from "./polling";

describe("ACTIVE_STATUSES", () => {
  it("正好是 LAYOUT §8 的三個未完成狀態", () => {
    expect([...ACTIVE_STATUSES]).toEqual([
      "awaiting_upload",
      "queued",
      "processing",
    ]);
  });

  it("終態不算 active", () => {
    expect(isActiveStatus("processing")).toBe(true);
    expect(isActiveStatus("succeeded")).toBe(false);
    expect(isActiveStatus("failed")).toBe(false);
    expect(isActiveStatus("canceled")).toBe(false);
    expect(isActiveStatus("rejected_quota")).toBe(false);
    // 未知狀態不輪詢，也不崩潰
    expect(isActiveStatus("something_new")).toBe(false);
  });
});

describe("pickActiveIds", () => {
  it("只挑未完成的 job", () => {
    const jobs = [
      { id: "a", status: "processing" },
      { id: "b", status: "succeeded" },
      { id: "c", status: "queued" },
      { id: "d", status: "failed" },
      { id: "e", status: "awaiting_upload" },
    ];
    expect(pickActiveIds(jobs)).toEqual(["a", "c", "e"]);
  });

  it("全部完成就回空陣列（請求歸零）", () => {
    expect(
      pickActiveIds([
        { id: "a", status: "succeeded" },
        { id: "b", status: "canceled" },
      ]),
    ).toEqual([]);
  });

  it("空值安全", () => {
    expect(pickActiveIds(undefined)).toEqual([]);
    expect(pickActiveIds(null)).toEqual([]);
    expect(pickActiveIds([])).toEqual([]);
  });

  it("上限 100 個 id（API.md §6.3）", () => {
    const jobs = Array.from({ length: 150 }, (_, i) => ({
      id: `id-${i}`,
      status: "processing",
    }));
    expect(pickActiveIds(jobs)).toHaveLength(100);
  });
});

describe("backoffInterval", () => {
  it("沒有失敗就用基礎間隔", () => {
    expect(backoffInterval(0, 3000)).toBe(3000);
    expect(backoffInterval(-1, 3000)).toBe(3000);
  });

  it("連續失敗時加倍", () => {
    expect(backoffInterval(1, 3000)).toBe(6000);
    expect(backoffInterval(2, 3000)).toBe(12000);
    expect(backoffInterval(3, 3000)).toBe(24000);
  });

  it("上限 30 秒", () => {
    expect(backoffInterval(4, 3000)).toBe(MAX_BACKOFF_MS);
    expect(backoffInterval(20, 3000)).toBe(MAX_BACKOFF_MS);
  });

  it("結果頁的 2 秒基礎間隔也一樣退避", () => {
    expect(backoffInterval(0, 2000)).toBe(2000);
    expect(backoffInterval(1, 2000)).toBe(4000);
    expect(backoffInterval(5, 2000)).toBe(MAX_BACKOFF_MS);
  });
});

describe("pickChanged", () => {
  it("updated_at 沒變就不算變更", () => {
    const seen = new Map([
      ["a", "2026-09-17T07:00:00.000Z"],
      ["b", "2026-09-17T07:00:00.000Z"],
    ]);
    const incoming = [
      { id: "a", updated_at: "2026-09-17T07:00:00.000Z" },
      { id: "b", updated_at: "2026-09-17T07:05:00.000Z" },
    ];
    expect(pickChanged(incoming, seen)).toEqual([
      { id: "b", updated_at: "2026-09-17T07:05:00.000Z" },
    ]);
  });

  it("沒看過的 id 一律算變更", () => {
    expect(
      pickChanged([{ id: "new", updated_at: "x" }], new Map()),
    ).toHaveLength(1);
  });
});
