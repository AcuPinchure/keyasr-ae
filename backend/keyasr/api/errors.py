"""單一錯誤例外與對應的 handler（API.md §3）。

所有 4xx / 5xx 都長這樣：

```json
{"error": {"code": "file_too_large", "message": "……", "details": {…}}}
```

`message` 一律繁體中文、可直接顯示；不含堆疊或內部路徑。
"""

from __future__ import annotations

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("keyasr.api")


class ApiError(Exception):
    """本專案唯一的 HTTP 錯誤例外。"""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: dict[str, Any] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details
        self.headers = headers

    def to_payload(self) -> dict[str, Any]:
        return error_payload(self.code, self.message, self.details)

    def __repr__(self) -> str:  # pragma: no cover - 除錯用
        return f"<ApiError {self.status_code} {self.code}>"


def error_payload(
    code: str, message: str, details: dict[str, Any] | None = None
) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details}}


def error_response(
    status_code: int,
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
) -> JSONResponse:
    return JSONResponse(
        status_code=status_code,
        content=error_payload(code, message, details),
        headers=headers,
    )


# ── 把 FastAPI / Starlette 的預設錯誤也塞進同一個信封 ───────────────────

#: HTTPException 的 status_code → 錯誤 code 對照（沒對到的用 `http_error`）
_HTTP_CODE_MAP: dict[int, str] = {
    400: "bad_request",
    401: "unauthenticated",
    403: "forbidden",
    404: "not_found",
    405: "method_not_allowed",
    409: "conflict",
    413: "file_too_large",
    415: "unsupported_media_type",
    429: "too_many_requests",
    500: "internal_error",
    503: "service_unavailable",
}

_HTTP_MESSAGE_MAP: dict[int, str] = {
    400: "請求格式或語意有誤。",
    401: "尚未登入或憑證已失效。",
    403: "權限不足。",
    404: "找不到指定的資源。",
    405: "不支援此 HTTP 方法。",
    409: "與目前狀態衝突，無法執行。",
    413: "檔案超過大小上限。",
    415: "不支援的媒體型態。",
    429: "請求過於頻繁，請稍後再試。",
    500: "伺服器發生未預期的錯誤。",
    503: "服務暫時無法使用，請稍後再試。",
}


def _validation_details(exc: RequestValidationError) -> dict[str, Any]:
    errors: list[dict[str, Any]] = []
    for err in exc.errors():
        loc = [str(part) for part in err.get("loc", ())]
        errors.append(
            {
                "loc": loc,
                "field": ".".join(loc[1:]) or ".".join(loc),
                "type": err.get("type", ""),
                "message": err.get("msg", ""),
            }
        )
    return {"errors": errors}


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    def _handle_api_error(request: Request, exc: ApiError) -> JSONResponse:
        return error_response(
            exc.status_code, exc.code, exc.message, exc.details, exc.headers
        )

    @app.exception_handler(RequestValidationError)
    def _handle_validation_error(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return error_response(
            422,
            "validation_error",
            "請求欄位驗證失敗，請檢查送出的資料。",
            _validation_details(exc),
        )

    @app.exception_handler(StarletteHTTPException)
    def _handle_http_exception(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        status = exc.status_code
        detail = exc.detail
        code = _HTTP_CODE_MAP.get(status, "http_error")
        message = _HTTP_MESSAGE_MAP.get(status, "請求無法完成。")
        details: dict[str, Any] | None = None
        if isinstance(detail, dict):
            details = detail
        elif isinstance(detail, str) and detail and detail != message:
            details = {"detail": detail}
        headers = dict(exc.headers) if exc.headers else None
        return error_response(status, code, message, details, headers)

    @app.exception_handler(Exception)
    def _handle_unexpected(request: Request, exc: Exception) -> JSONResponse:
        logger.exception("未預期的例外：%s %s", request.method, request.url.path)
        return error_response(
            500, "internal_error", "伺服器發生未預期的錯誤，請稍後再試。"
        )
