import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ApiError,
  buildQuery,
  clearTokens,
  getAccessToken,
  http,
  isApiError,
  parseContentDispositionFilename,
  setAccessToken,
  setRefreshToken,
  __resetClientState,
} from "./client";

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
    ...init,
  });
}

function errorResponse(
  status: number,
  code: string,
  message = "boom",
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  __resetClientState();
  window.localStorage.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  __resetClientState();
  window.localStorage.clear();
});

describe("buildQuery", () => {
  it("略過 null / undefined / 空字串", () => {
    expect(buildQuery({ a: 1, b: null, c: undefined, d: "", e: "x" })).toBe(
      "?a=1&e=x",
    );
  });

  it("陣列重複出現（API.md §6.1 的 status 聯集）", () => {
    expect(buildQuery({ status: ["queued", "processing"] })).toBe(
      "?status=queued&status=processing",
    );
  });

  it("沒有參數就回空字串", () => {
    expect(buildQuery()).toBe("");
    expect(buildQuery({})).toBe("");
  });
});

describe("parseContentDispositionFilename", () => {
  it("優先取 RFC 5987 的 filename*", () => {
    const header =
      "attachment; filename*=UTF-8''%E4%B9%9D%E6%9C%88%E9%83%A8%E9%96%80%E6%9C%83%E8%AD%B0.md";
    expect(parseContentDispositionFilename(header, "fallback.md")).toBe(
      "九月部門會議.md",
    );
  });

  it("沒有 filename* 就退回 filename=", () => {
    expect(
      parseContentDispositionFilename('attachment; filename="notes.md"', "x.md"),
    ).toBe("notes.md");
  });

  it("完全沒有就用 fallback", () => {
    expect(parseContentDispositionFilename(null, "fallback.md")).toBe("fallback.md");
    expect(parseContentDispositionFilename("attachment", "fallback.md")).toBe(
      "fallback.md",
    );
  });
});

describe("錯誤處理", () => {
  it("把錯誤信封轉成 ApiError", async () => {
    fetchMock.mockResolvedValueOnce(
      errorResponse(402, "insufficient_credits", "餘額不足", { "Retry-After": "30" }),
    );

    const error = await http.get("/jobs").catch((e) => e);
    expect(isApiError(error)).toBe(true);
    expect((error as ApiError).status).toBe(402);
    expect((error as ApiError).code).toBe("insufficient_credits");
    expect((error as ApiError).message).toBe("餘額不足");
    expect((error as ApiError).retryAfter).toBe(30);
  });

  it("204 回 undefined", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(http.delete("/jobs/1")).resolves.toBeUndefined();
  });

  it("fetch reject 轉成 network_error", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const error = await http.get("/jobs").catch((e) => e);
    expect(isApiError(error)).toBe(true);
    expect((error as ApiError).code).toBe("network_error");
    expect((error as ApiError).status).toBe(0);
  });
});

describe("refresh 佇列", () => {
  it("兩個平行的 401 只會觸發一次 refresh，然後各自重放", async () => {
    setAccessToken("old-access");
    setRefreshToken("refresh-1");

    let refreshCalls = 0;
    let refreshResolve!: (value: Response) => void;
    const refreshPending = new Promise<Response>((resolve) => {
      refreshResolve = resolve;
    });

    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const path = String(url);

      if (path.endsWith("/auth/refresh")) {
        refreshCalls += 1;
        return refreshPending;
      }

      const auth = (init?.headers as Record<string, string>)?.Authorization;
      // 舊 token → 401；新 token → 200
      if (auth === "Bearer new-access") {
        return Promise.resolve(jsonResponse({ ok: path }));
      }
      return Promise.resolve(errorResponse(401, "invalid_token", "token 已過期"));
    });

    const a = http.get<{ ok: string }>("/jobs");
    const b = http.get<{ ok: string }>("/users");

    // 讓兩個請求都撞到 401 並進入 refresh
    await vi.waitFor(() => expect(refreshCalls).toBe(1));

    refreshResolve(
      jsonResponse({ access_token: "new-access", refresh_token: "refresh-2" }),
    );

    const [resA, resB] = await Promise.all([a, b]);

    // 關鍵：只 refresh 一次。多次輪替會互相使對方失效（API.md §2.2）
    expect(refreshCalls).toBe(1);
    expect(resA.ok).toContain("/jobs");
    expect(resB.ok).toContain("/users");
    expect(getAccessToken()).toBe("new-access");
    expect(window.localStorage.getItem("keyasr.refresh_token")).toBe("refresh-2");
  });

  it("refresh 失敗時清空 token 並往外丟", async () => {
    setAccessToken("old-access");
    setRefreshToken("refresh-1");

    fetchMock.mockImplementation((url: string) => {
      if (String(url).endsWith("/auth/refresh")) {
        return Promise.resolve(
          errorResponse(401, "token_reuse_detected", "憑證外洩"),
        );
      }
      return Promise.resolve(errorResponse(401, "invalid_token"));
    });

    const error = await http.get("/jobs").catch((e) => e);
    expect(isApiError(error)).toBe(true);
    expect((error as ApiError).code).toBe("token_reuse_detected");
    expect(getAccessToken()).toBeNull();
    expect(window.localStorage.getItem("keyasr.refresh_token")).toBeNull();
  });

  it("沒有 refresh token 就不打 /auth/refresh", async () => {
    setAccessToken("old-access");
    clearTokens();
    setAccessToken("old-access");

    fetchMock.mockResolvedValue(errorResponse(401, "invalid_token"));

    await http.get("/jobs").catch(() => undefined);

    const refreshCalls = fetchMock.mock.calls.filter((c) =>
      String(c[0]).endsWith("/auth/refresh"),
    );
    expect(refreshCalls).toHaveLength(0);
  });

  it("skipAuth 的請求收到 401 不會嘗試 refresh", async () => {
    setRefreshToken("refresh-1");
    fetchMock.mockResolvedValue(errorResponse(401, "invalid_credentials"));

    const error = await http
      .post("/auth/login", { username: "a", password: "b" }, { skipAuth: true })
      .catch((e) => e);

    expect((error as ApiError).code).toBe("invalid_credentials");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
