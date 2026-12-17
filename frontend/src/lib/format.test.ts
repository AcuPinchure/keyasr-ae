import { describe, expect, it } from "vitest";

import {
  EM_DASH,
  formatBytes,
  formatDateTime,
  formatDuration,
  formatRelative,
  formatTimestamp,
  formatUsd,
  initialsOf,
  setDayjsLocale,
  usdToNumber,
} from "./format";

describe("formatDuration", () => {
  it("轉成 H:MM:SS", () => {
    expect(formatDuration(4521000)).toBe("1:15:21");
    expect(formatDuration(2530000)).toBe("0:42:10");
    expect(formatDuration(0)).toBe("0:00:00");
  });

  it("超過一小時仍用同一格式", () => {
    expect(formatDuration(3600000 * 25)).toBe("25:00:00");
  });

  it("無值或負值回破折號", () => {
    expect(formatDuration(null)).toBe(EM_DASH);
    expect(formatDuration(undefined)).toBe(EM_DASH);
    expect(formatDuration(-1)).toBe(EM_DASH);
    expect(formatDuration(Number.NaN)).toBe(EM_DASH);
  });

  it("捨去到秒", () => {
    expect(formatDuration(1999)).toBe("0:00:01");
  });
});

describe("formatTimestamp", () => {
  it("零補兩位", () => {
    expect(formatTimestamp(3120)).toBe("00:00:03");
    expect(formatTimestamp(4521000)).toBe("01:15:21");
  });
});

describe("formatUsd", () => {
  it("後端的六位小數字串轉成兩位", () => {
    expect(formatUsd("12.480000")).toBe("$12.48");
    expect(formatUsd("0.500000")).toBe("$0.50");
    expect(formatUsd("2.285000")).toBe("$2.29");
  });

  it("負數把負號放在 $ 之前", () => {
    expect(formatUsd("-3.200000")).toBe("-$3.20");
  });

  it("null / 空字串回破折號，可覆寫", () => {
    expect(formatUsd(null)).toBe(EM_DASH);
    expect(formatUsd("")).toBe(EM_DASH);
    expect(formatUsd(undefined, { fallback: "無上限" })).toBe("無上限");
  });

  it("不是數字的字串回 fallback", () => {
    expect(formatUsd("abc")).toBe(EM_DASH);
  });
});

describe("usdToNumber", () => {
  it("轉數字或 null", () => {
    expect(usdToNumber("12.480000")).toBeCloseTo(12.48);
    expect(usdToNumber(null)).toBeNull();
    expect(usdToNumber("nope")).toBeNull();
  });
});

describe("formatRelative", () => {
  const now = new Date("2026-09-17T12:00:00.000Z");

  it("24 小時內回相對時間", () => {
    setDayjsLocale("en");
    const threeMinutesAgo = new Date(now.getTime() - 3 * 60 * 1000).toISOString();
    expect(formatRelative(threeMinutesAgo, now)).toMatch(/minutes ago/);
  });

  it("超過 24 小時回絕對時間", () => {
    const threeDaysAgo = new Date(
      now.getTime() - 3 * 24 * 60 * 60 * 1000,
    ).toISOString();
    expect(formatRelative(threeDaysAgo, now)).toMatch(/^2026-09-14 /);
  });

  it("無值回破折號", () => {
    expect(formatRelative(null, now)).toBe(EM_DASH);
    expect(formatRelative("not-a-date", now)).toBe(EM_DASH);
  });
});

describe("formatDateTime", () => {
  it("輸出 YYYY-MM-DD HH:mm", () => {
    expect(formatDateTime("2026-09-17T07:04:12.318Z")).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
    expect(formatDateTime(null)).toBe(EM_DASH);
  });
});

describe("formatBytes", () => {
  it("挑合適的單位", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(734003200)).toBe("700 MB");
    expect(formatBytes(null)).toBe(EM_DASH);
  });
});

describe("initialsOf", () => {
  it("英文取首尾字母、中文取後兩字", () => {
    expect(initialsOf("Alice Chen")).toBe("AC");
    expect(initialsOf("richard")).toBe("RI");
    expect(initialsOf("王小明")).toBe("小明");
    expect(initialsOf(null)).toBe("?");
  });
});
