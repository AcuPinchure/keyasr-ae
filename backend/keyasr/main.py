"""FastAPI 應用工廠。

lifespan 負責：
1. bootstrap 初始管理者（DB.md §7，只在 `users` 表為空時）
2. 啟動 / 停止同進程 worker（`keyasr.worker.runner`，Agent C 的範圍）
   —— 模組還不存在時以 `ImportError` 靜默略過，讓後端在 worker 落地前也能跑。
"""

from __future__ import annotations

import importlib.util
import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from keyasr import __version__
from keyasr.api import auth as auth_api
from keyasr.api import dictionary as dictionary_api
from keyasr.api import jobs as jobs_api
from keyasr.api import openrouter_key as openrouter_key_api
from keyasr.api import pricing as pricing_api
from keyasr.api import transcripts as transcripts_api
from keyasr.api import users as users_api
from keyasr.api.errors import register_exception_handlers
from keyasr.db.session import session_scope
from keyasr.services.users import bootstrap_admin
from keyasr.settings import settings
from keyasr.web import mount_frontend

logger = logging.getLogger("keyasr")

API_PREFIX = "/api/v1"


def configure_logging() -> None:
    """讓 `keyasr.*` 的 INFO 訊息（worker 啟動、轉檔結果、清理排程）看得到。

    uvicorn 只設定自己的 logger（`propagate = False`），root 是空的，所以這裡補一個
    handler 不會讓 uvicorn 的輸出重複。已經有人設定過 root 就不覆蓋。
    """
    if not logging.getLogger().handlers:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)-8s %(name)s %(message)s",
        )
    logging.getLogger("keyasr").setLevel(logging.INFO)


# ── Worker 掛載點（Agent C）────────────────────────────────────────────


WORKER_MODULE = "keyasr.worker.runner"


def _worker_module_exists() -> bool:
    """Agent C 的 worker 模組還沒落地時，整個服務仍要能跑起來。

    只在「模組不存在」時略過；模組存在但自己 import 壞掉的話要照常炸出來，
    否則錯字會被靜默吞掉。
    """
    try:
        return importlib.util.find_spec(WORKER_MODULE) is not None
    except ModuleNotFoundError:
        return False


def start_worker() -> None:
    """啟動同進程 worker。"""
    if not settings.WORKER_ENABLED:
        logger.info("WORKER_ENABLED=false，略過 worker 啟動。")
        return
    if not _worker_module_exists():
        logger.info("尚未提供 %s，略過 worker 啟動。", WORKER_MODULE)
        return
    from keyasr.worker.runner import start_worker as _start  # noqa: PLC0415

    _start()
    logger.info("worker 已啟動（concurrency=%s）", settings.WORKER_CONCURRENCY)


def stop_worker() -> None:
    """停止同進程 worker。"""
    if not settings.WORKER_ENABLED or not _worker_module_exists():
        return
    from keyasr.worker.runner import stop_worker as _stop  # noqa: PLC0415

    _stop()
    logger.info("worker 已停止。")


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    with session_scope() as db:
        bootstrap_admin(db)

    start_worker()
    try:
        yield
    finally:
        stop_worker()


# ── App ───────────────────────────────────────────────────────────────


def create_app() -> FastAPI:
    configure_logging()
    app = FastAPI(
        title="KEYASR API",
        version=__version__,
        description="影音轉逐字稿服務。契約見 docs/backend/API.md。",
        openapi_url=f"{API_PREFIX}/openapi.json",
        docs_url=f"{API_PREFIX}/docs",
        redoc_url=None,
        lifespan=lifespan,
    )

    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
            expose_headers=["Retry-After", "Content-Disposition"],
        )

    register_exception_handlers(app)

    @app.get(f"{API_PREFIX}/health", tags=["meta"], summary="健康檢查")
    def health() -> dict[str, str]:
        return {"status": "ok", "version": __version__}

    # ── Routers ──────────────────────────────────────────────────────
    # 新增 router 時在這裡註冊；路徑前綴一律 /api/v1。
    # jobs 要在 transcripts 之前，且 jobs router 內部 `GET /jobs/status`
    # 已宣告在 `GET /jobs/{job_id}` 之前（API.md §6.3）。
    app.include_router(auth_api.router, prefix=API_PREFIX)
    app.include_router(users_api.router, prefix=API_PREFIX)
    app.include_router(dictionary_api.router, prefix=API_PREFIX)
    app.include_router(jobs_api.router, prefix=API_PREFIX)
    app.include_router(transcripts_api.router, prefix=API_PREFIX)
    app.include_router(pricing_api.router, prefix=API_PREFIX)
    app.include_router(openrouter_key_api.router, prefix=API_PREFIX)

    # 前端要最後掛，/api 路由與 /api/v1/docs 才不會被 catch-all 吃掉
    if settings.frontend_dist_dir.is_dir():
        mount_frontend(app, settings.frontend_dist_dir)

    return app


app = create_app()
