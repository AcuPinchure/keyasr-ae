"""環境設定 — 變數名與 docs/backend/API.md §12 完全一致。

注意：`INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD` 取代了舊的 `USERNAME` /
`PASSWORD`（DB.md §7）—— `USERNAME` 在部分系統是既有的環境變數，沿用原名會讓
`.env` 的設定被靜默忽略。
"""

from __future__ import annotations

from decimal import Decimal
from functools import cached_property
from pathlib import Path

from cryptography.fernet import Fernet
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# backend/keyasr/settings.py -> backend/keyasr -> backend -> <repo root>
REPO_ROOT = Path(__file__).resolve().parents[2]

DEFAULT_ALLOWED_MIME_TYPES = (
    "audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/x-wav,audio/flac,"
    "audio/ogg,audio/webm,video/mp4,video/quicktime,video/x-matroska,video/webm"
)


def _split_csv(raw: str) -> list[str]:
    return [item.strip() for item in raw.split(",") if item.strip()]


class Settings(BaseSettings):
    """全部由環境變數 / 根目錄 `.env` 提供。作業系統環境變數優先於 `.env`。"""

    model_config = SettingsConfigDict(
        env_file=str(REPO_ROOT / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
        hide_input_in_errors=True,
    )

    # ── 資料庫 ────────────────────────────────────────────────────────
    DATABASE_URL: str
    TEST_DATABASE_URL: str = (
        "postgresql+psycopg://keyasr:keyasr@localhost:5432/keyasr_test"
    )

    # ── JWT ──────────────────────────────────────────────────────────
    JWT_SECRET: str
    JWT_ACCESS_TTL_SECONDS: int = 900
    JWT_REFRESH_TTL_SECONDS: int = 1209600

    # ── OpenRouter / 模型 ────────────────────────────────────────────
    #: 加密使用者 OpenRouter key 的 Fernet 金鑰（產生：`Fernet.generate_key()`）。換掉後舊的 key 全部失效。
    OPENROUTER_KEY_SECRET: str
    #: 使用者 key 餘額 / 用量（`GET /key`）的行程內快取秒數
    KEY_STATUS_CACHE_SECONDS: int = 60
    OPENROUTER_BASE_URL: str = "https://openrouter.ai/api/v1"
    #: OpenRouter 的模型 id（含供應商前綴）
    TRANSCRIBE_MODEL: str = "microsoft/mai-transcribe-2.5"
    #: 單一 OpenRouter 請求的逾時（秒）。2621 s 的片段實測 15 s 回來，600 s 是 40 倍餘裕。
    OPENROUTER_TIMEOUT_SECONDS: float = 600.0
    #: VAD 與聲紋模型所在目錄（`scripts/fetch_models.py` 下載到這裡）。相對路徑以 repo 根目錄為準。
    MODELS_DIR: str = "./models"

    # ── 成本估算 ────────────────────────────────────────────────────
    #: OpenRouter 抓不到單價時的退路（每音訊分鐘 USD）
    PRICE_PER_AUDIO_MINUTE_USD: Decimal = Decimal("0.0016667")
    #: OpenRouter 單價的行程內快取秒數
    PRICING_CACHE_SECONDS: int = 3600
    ESTIMATE_BITRATE_KBPS: int = 128

    # ── 媒體暫存與上傳 ────────────────────────────────────────────────
    MEDIA_ROOT: str = "/var/lib/keyasr/media"
    # 打包後的前端目錄；存在時由後端直接提供（相對路徑以專案根目錄為基準）
    FRONTEND_DIST_DIR: str = "./frontend/dist"
    MAX_UPLOAD_BYTES: int = 5_368_709_120
    UPLOAD_CHUNK_SIZE: int = 8_388_608
    UPLOAD_EXPIRY_HOURS: int = 24
    RETRY_WINDOW_HOURS: int = 24
    # 逗號分隔字串；請用 `allowed_mime_types` 取得已解析的集合。
    ALLOWED_MIME_TYPES: str = DEFAULT_ALLOWED_MIME_TYPES

    # ── Worker / Pipeline ────────────────────────────────────────────
    WORKER_ENABLED: bool = True
    WORKER_CONCURRENCY: int = 1
    WORKER_HEARTBEAT_SECONDS: int = 30
    WORKER_POLL_SECONDS: float = 1.0
    #: `openrouter`＝真的 mai-transcribe-2；`fake` 只給測試與離線展示用，要明確指定
    PIPELINE_IMPL: str = "openrouter"
    FAKE_PIPELINE_SECONDS: int = 30

    # ── 匯出 ─────────────────────────────────────────────────────────
    EXPORT_TIMEZONE: str = "Asia/Taipei"

    # ── 初始管理者（DB.md §7）─────────────────────────────────────────
    INIT_ADMIN_USERNAME: str | None = None
    INIT_ADMIN_PASSWORD: str | None = None

    # ── CORS ─────────────────────────────────────────────────────────
    # 逗號分隔字串；請用 `cors_origins` 取得已解析的 list。
    CORS_ORIGINS: str = ""

    @field_validator("OPENROUTER_KEY_SECRET")
    @classmethod
    def _must_be_fernet_key(cls, value: str) -> str:
        try:
            Fernet(value)
        except Exception as exc:  # noqa: BLE001 - 訊息不得帶出金鑰內容
            raise ValueError("OPENROUTER_KEY_SECRET 必須是有效的 Fernet 金鑰") from exc
        return value

    # ── 解析後的衍生值 ────────────────────────────────────────────────
    @cached_property
    def allowed_mime_types(self) -> frozenset[str]:
        return frozenset(m.lower() for m in _split_csv(self.ALLOWED_MIME_TYPES))

    @cached_property
    def cors_origins(self) -> list[str]:
        return _split_csv(self.CORS_ORIGINS)

    @cached_property
    def media_root(self) -> Path:
        path = Path(self.MEDIA_ROOT)
        if not path.is_absolute():
            path = REPO_ROOT / path
        return path

    @cached_property
    def frontend_dist_dir(self) -> Path:
        path = Path(self.FRONTEND_DIST_DIR)
        if not path.is_absolute():
            path = REPO_ROOT / path
        return path

    @cached_property
    def models_dir(self) -> Path:
        path = Path(self.MODELS_DIR)
        if not path.is_absolute():
            path = REPO_ROOT / path
        return path


settings = Settings()  # type: ignore[call-arg]


def get_settings() -> Settings:
    """FastAPI 依賴用；目前直接回單例。"""
    return settings
