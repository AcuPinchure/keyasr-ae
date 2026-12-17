"""提供打包後的前端（SPA）。

`mount_frontend` 必須在所有 API router 之後呼叫，這樣 `/api/...` 的路由永遠優先，
catch-all 只會接到沒人認領的路徑。
"""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from starlette.staticfiles import StaticFiles
from starlette.types import Scope

from keyasr.api.errors import ApiError

IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
NO_CACHE = "no-cache"


class ImmutableStaticFiles(StaticFiles):
    """`/assets/*`：檔名帶 hash，可以永久快取。"""

    async def get_response(self, path: str, scope: Scope):
        response = await super().get_response(path, scope)
        if response.status_code == 200:
            response.headers["Cache-Control"] = IMMUTABLE_CACHE
        return response


def mount_frontend(app: FastAPI, dist_dir: Path) -> None:
    root = dist_dir.resolve()
    index = root / "index.html"

    # 缺檔的 asset 由 StaticFiles 回 404，絕不退回 index.html
    app.mount(
        "/assets",
        ImmutableStaticFiles(directory=root / "assets", check_dir=False),
        name="frontend-assets",
    )

    @app.api_route(
        "/{full_path:path}",
        methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        include_in_schema=False,
    )
    def spa(full_path: str, request: Request) -> FileResponse:
        # 已註冊的 API 路由會先匹配；走到這裡的 /api/* 一律是 JSON 404（任何方法）
        if (
            full_path == "api"
            or full_path.startswith("api/")
            or request.method not in ("GET", "HEAD")
        ):
            raise ApiError(404, "not_found", "找不到指定的資源。")

        if full_path:
            try:
                candidate = (root / full_path).resolve()
                # 只放行直接位於 dist 根目錄的實體檔；其餘（含 ../ 逃逸）一律當作 SPA 路由
                if (
                    candidate.parent == root
                    and not candidate.name.startswith(".")
                    and candidate.is_file()
                ):
                    return FileResponse(candidate)
            except (ValueError, OSError):  # 例如路徑含 NUL
                pass

        return FileResponse(index, headers={"Cache-Control": NO_CACHE})
