import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nextProvider } from "react-i18next";

import i18n from "@/lib/i18n";

import { StatusPill, toneForJobStatus } from "./StatusPill";

function renderPill(ui: React.ReactElement) {
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

describe("toneForJobStatus", () => {
  it("七個 API status 對到 LAYOUT §6 的五種色票", () => {
    expect(toneForJobStatus("awaiting_upload")).toBe("running");
    expect(toneForJobStatus("queued")).toBe("pending");
    expect(toneForJobStatus("processing")).toBe("running");
    expect(toneForJobStatus("succeeded")).toBe("done");
    expect(toneForJobStatus("failed")).toBe("failed");
    expect(toneForJobStatus("canceled")).toBe("unknown");
    expect(toneForJobStatus("rejected_quota")).toBe("failed");
  });

  it("未知 status 退成 unknown，不崩潰", () => {
    expect(toneForJobStatus("brand_new_status")).toBe("unknown");
    expect(toneForJobStatus(null)).toBe("unknown");
    expect(toneForJobStatus(undefined)).toBe("unknown");
  });
});

describe("<StatusPill>", () => {
  it("由 jobStatus 查出中文標籤", () => {
    renderPill(<StatusPill jobStatus="processing" data-testid="job-status-pill" />);
    expect(screen.getByTestId("job-status-pill")).toHaveTextContent("轉檔中");
  });

  it("未知 status 原樣顯示字串", () => {
    renderPill(<StatusPill jobStatus="brand_new_status" data-testid="pill" />);
    expect(screen.getByTestId("pill")).toHaveTextContent("brand_new_status");
  });

  it("成功狀態帶綠色色票", () => {
    renderPill(<StatusPill jobStatus="succeeded" data-testid="pill" />);
    expect(screen.getByTestId("pill").className).toContain("text-state-success");
  });

  it("fixedWidth 在表格欄位裡固定 75px", () => {
    renderPill(<StatusPill jobStatus="queued" fixedWidth data-testid="pill" />);
    expect(screen.getByTestId("pill").className).toContain("w-[75px]");
  });

  it("label 可以覆寫", () => {
    renderPill(<StatusPill status="done" label="啟用" data-testid="pill" />);
    expect(screen.getByTestId("pill")).toHaveTextContent("啟用");
  });
});
