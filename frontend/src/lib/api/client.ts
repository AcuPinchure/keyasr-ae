/**
 * HTTP 客戶端。
 *
 * - access token 只放記憶體（module 變數），不進 localStorage（LAYOUT §3.1）
 * - refresh token 放 localStorage（跨分頁與重新整理存活）
 * - 同一時間只允許一個 refresh 在飛；401 時暫停、refresh 完再重放（LAYOUT §3.1）
 * - 錯誤一律轉成 ApiError，code 取自後端錯誤信封（API.md §3）
 */

export const API_BASE = "/api/v1";
export const REFRESH_TOKEN_STORAGE_KEY = "keyasr.refresh_token";

// ---------------------------------------------------------------------------
// ApiError
// ---------------------------------------------------------------------------

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;
  readonly retryAfter?: number;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    details?: unknown;
    retryAfter?: number;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
    this.retryAfter = init.retryAfter;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}

/** 網路層失敗（fetch reject / 離線），與後端回的 4xx/5xx 區分開。 */
export const NETWORK_ERROR_CODE = "network_error";

// ---------------------------------------------------------------------------
// Token 狀態
// ---------------------------------------------------------------------------

let accessToken: string | null = null;

/** 401 且 refresh 失敗時呼叫，由 AuthProvider 注入（清狀態 + 導向 /login）。 */
type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

export function getAccessToken(): string | null {
  return accessToken;
}

export function getRefreshToken(): string | null {
  try {
    return window.localStorage.getItem(REFRESH_TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setRefreshToken(token: string | null): void {
  try {
    if (token === null) window.localStorage.removeItem(REFRESH_TOKEN_STORAGE_KEY);
    else window.localStorage.setItem(REFRESH_TOKEN_STORAGE_KEY, token);
  } catch {
    /* Safari private mode 等情境：忽略，退化成 session-only */
  }
}

export function clearTokens(): void {
  accessToken = null;
  setRefreshToken(null);
}

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

// ---------------------------------------------------------------------------
// 錯誤解析
// ---------------------------------------------------------------------------

function parseRetryAfter(res: Response): number | undefined {
  const raw = res.headers.get("Retry-After");
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return seconds;
  const date = Date.parse(raw);
  if (Number.isNaN(date)) return undefined;
  return Math.max(0, Math.round((date - Date.now()) / 1000));
}

async function toApiError(res: Response): Promise<ApiError> {
  let code = `http_${res.status}`;
  let message = `請求失敗（${res.status}）`;
  let details: unknown;

  try {
    const body = (await res.json()) as {
      error?: { code?: string; message?: string; details?: unknown };
    };
    if (body?.error) {
      if (body.error.code) code = body.error.code;
      if (body.error.message) message = body.error.message;
      details = body.error.details;
    }
  } catch {
    /* 非 JSON 主體（例如 nginx 的 502 HTML）— 保留預設訊息 */
  }

  return new ApiError({
    status: res.status,
    code,
    message,
    details,
    retryAfter: parseRetryAfter(res),
  });
}

// ---------------------------------------------------------------------------
// Refresh：全域只允許一個在飛
// ---------------------------------------------------------------------------

export interface TokenPair {
  access_token: string;
  refresh_token: string;
}

let inFlightRefresh: Promise<string> | null = null;

/** 供測試重置模組狀態。 */
export function __resetClientState(): void {
  accessToken = null;
  inFlightRefresh = null;
  onUnauthorized = null;
}

async function performRefresh(): Promise<string> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    throw new ApiError({
      status: 401,
      code: "invalid_refresh_token",
      message: "登入階段已失效，請重新登入。",
    });
  }

  const res = await fetch(`${API_BASE}/auth/refresh`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ refresh_token: refreshToken }),
  });

  if (!res.ok) throw await toApiError(res);

  const data = (await res.json()) as TokenPair;
  setAccessToken(data.access_token);
  setRefreshToken(data.refresh_token);
  return data.access_token;
}

/**
 * 取得新的 access token。多個平行呼叫共用同一個 promise —
 * 否則每個 401 都各自輪替一次 refresh token，彼此使對方失效
 * （API.md §2.2 的 token_reuse_detected）。
 */
export function refreshAccessToken(): Promise<string> {
  if (inFlightRefresh) return inFlightRefresh;

  inFlightRefresh = performRefresh().finally(() => {
    inFlightRefresh = null;
  });

  return inFlightRefresh;
}

// ---------------------------------------------------------------------------
// 請求
// ---------------------------------------------------------------------------

export interface RequestOptions {
  method?: string;
  /** JSON-serialisable 主體。 */
  body?: unknown;
  query?: QueryParams;
  signal?: AbortSignal;
  /** 不帶 Authorization、401 時不嘗試 refresh（登入 / refresh 自己用）。 */
  skipAuth?: boolean;
  headers?: Record<string, string>;
}

export type QueryValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | Array<string | number | boolean>;
export type QueryParams = Record<string, QueryValue>;

export function buildQuery(params?: QueryParams): string {
  if (!params) return "";
  const sp = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      // API.md §6.1：status 可重複出現以表示聯集
      for (const v of value) sp.append(key, String(v));
    } else {
      sp.append(key, String(value));
    }
  }
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

function authHeaders(skipAuth?: boolean): Record<string, string> {
  if (skipAuth || !accessToken) return {};
  return { Authorization: `Bearer ${accessToken}` };
}

async function rawFetch(path: string, options: RequestOptions): Promise<Response> {
  const { method = "GET", body, query, signal, skipAuth, headers } = options;

  const init: RequestInit = {
    method,
    signal,
    headers: {
      Accept: "application/json",
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...authHeaders(skipAuth),
      ...headers,
    },
  };
  if (body !== undefined) init.body = JSON.stringify(body);

  try {
    return await fetch(`${API_BASE}${path}${buildQuery(query)}`, init);
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new ApiError({
      status: 0,
      code: NETWORK_ERROR_CODE,
      message: "無法連線到伺服器，請確認網路狀態後再試。",
    });
  }
}

/**
 * 發一次請求；401 時走 refresh → 重放一次。
 * refresh 失敗即清空狀態並觸發 onUnauthorized。
 */
async function requestWithRetry(
  path: string,
  options: RequestOptions,
): Promise<Response> {
  let res = await rawFetch(path, options);

  if (res.status !== 401 || options.skipAuth) return res;

  try {
    await refreshAccessToken();
  } catch (e) {
    clearTokens();
    onUnauthorized?.();
    if (isApiError(e)) throw e;
    throw new ApiError({
      status: 401,
      code: "invalid_refresh_token",
      message: "登入階段已失效，請重新登入。",
    });
  }

  res = await rawFetch(path, options);

  if (res.status === 401) {
    clearTokens();
    onUnauthorized?.();
  }
  return res;
}

/** JSON 請求，回傳解析後的主體。204 回傳 undefined。 */
export async function request<T>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const res = await requestWithRetry(path, options);
  if (!res.ok) throw await toApiError(res);
  if (res.status === 204 || res.headers.get("Content-Length") === "0") {
    return undefined as T;
  }
  const text = await res.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

export const http = {
  get: <T>(path: string, options: Omit<RequestOptions, "method" | "body"> = {}) =>
    request<T>(path, { ...options, method: "GET" }),
  post: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    request<T>(path, { ...options, method: "POST", body }),
  patch: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    request<T>(path, { ...options, method: "PATCH", body }),
  put: <T>(path: string, body?: unknown, options: RequestOptions = {}) =>
    request<T>(path, { ...options, method: "PUT", body }),
  delete: <T>(path: string, options: RequestOptions = {}) =>
    request<T>(path, { ...options, method: "DELETE" }),
};

// ---------------------------------------------------------------------------
// 二進位上傳（分塊）
// ---------------------------------------------------------------------------

export interface UploadOptions {
  signal?: AbortSignal;
  /** 已送出的 bytes / 該塊總 bytes。 */
  onProgress?: (loaded: number, total: number) => void;
}

/**
 * `PUT application/octet-stream`，用 XMLHttpRequest 以取得可靠的上傳進度
 * （fetch 沒有上傳進度事件，LAYOUT §5.4）。401 時先 refresh 再重送一次。
 */
export async function putBinary<T>(
  path: string,
  blob: Blob,
  options: UploadOptions = {},
): Promise<T> {
  try {
    return await putBinaryOnce<T>(path, blob, options);
  } catch (e) {
    if (isApiError(e) && e.status === 401) {
      try {
        await refreshAccessToken();
      } catch (refreshError) {
        clearTokens();
        onUnauthorized?.();
        throw refreshError;
      }
      return await putBinaryOnce<T>(path, blob, options);
    }
    throw e;
  }
}

function putBinaryOnce<T>(
  path: string,
  blob: Blob,
  options: UploadOptions,
): Promise<T> {
  const { signal, onProgress } = options;

  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Aborted", "AbortError"));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("PUT", `${API_BASE}${path}`, true);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    if (accessToken) xhr.setRequestHeader("Authorization", `Bearer ${accessToken}`);
    xhr.responseType = "text";

    const onAbort = () => xhr.abort();
    signal?.addEventListener("abort", onAbort, { once: true });

    const cleanup = () => signal?.removeEventListener("abort", onAbort);

    if (onProgress) {
      xhr.upload.onprogress = (event) => {
        onProgress(event.loaded, event.lengthComputable ? event.total : blob.size);
      };
    }

    xhr.onload = () => {
      cleanup();
      const status = xhr.status;
      if (status >= 200 && status < 300) {
        if (!xhr.responseText) {
          resolve(undefined as T);
          return;
        }
        try {
          resolve(JSON.parse(xhr.responseText) as T);
        } catch {
          resolve(undefined as T);
        }
        return;
      }

      let code = `http_${status}`;
      let message = `上傳失敗（${status}）`;
      let details: unknown;
      try {
        const body = JSON.parse(xhr.responseText) as {
          error?: { code?: string; message?: string; details?: unknown };
        };
        if (body?.error) {
          if (body.error.code) code = body.error.code;
          if (body.error.message) message = body.error.message;
          details = body.error.details;
        }
      } catch {
        /* 非 JSON 主體 */
      }
      const retryAfterHeader = xhr.getResponseHeader("Retry-After");
      const retryAfter = retryAfterHeader ? Number(retryAfterHeader) : undefined;
      reject(
        new ApiError({
          status,
          code,
          message,
          details,
          retryAfter: Number.isFinite(retryAfter) ? retryAfter : undefined,
        }),
      );
    };

    xhr.onerror = () => {
      cleanup();
      reject(
        new ApiError({
          status: 0,
          code: NETWORK_ERROR_CODE,
          message: "上傳連線中斷，請稍後重試。",
        }),
      );
    };

    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };

    xhr.send(blob);
  });
}

// ---------------------------------------------------------------------------
// 檔案下載（匯出）
// ---------------------------------------------------------------------------

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

const FILENAME_STAR_RE = /filename\*=\s*UTF-8''([^;]+)/i;
const FILENAME_RE = /filename="?([^";]+)"?/i;

/** 解析 Content-Disposition，優先取 RFC 5987 的 `filename*=UTF-8''…`（API.md §8.1）。 */
export function parseContentDispositionFilename(
  header: string | null,
  fallback: string,
): string {
  if (!header) return fallback;

  const star = FILENAME_STAR_RE.exec(header);
  if (star?.[1]) {
    try {
      return decodeURIComponent(star[1].trim());
    } catch {
      /* 壞掉的百分比編碼：往下用 filename= */
    }
  }

  const plain = FILENAME_RE.exec(header);
  if (plain?.[1]) return plain[1].trim();

  return fallback;
}

/** 下載二進位/文字資源，回傳 blob 與由 Content-Disposition 決定的檔名。 */
export async function downloadFile(
  path: string,
  options: Omit<RequestOptions, "method" | "body"> & { fallbackFilename?: string } = {},
): Promise<DownloadedFile> {
  const { fallbackFilename = "download", ...rest } = options;
  const res = await requestWithRetry(path, { ...rest, method: "GET" });
  if (!res.ok) throw await toApiError(res);

  return {
    blob: await res.blob(),
    filename: parseContentDispositionFilename(
      res.headers.get("Content-Disposition"),
      fallbackFilename,
    ),
  };
}

/** 觸發瀏覽器另存新檔。 */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // revoke 排在下一輪 task，Safari 在同步 revoke 時會取消下載
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
