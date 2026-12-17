"""pytest 環境。

- 連線到本機 docker compose 的 Postgres，建立（必要時）`keyasr_test` 資料庫
- 跑一次 alembic migration 建 schema
- 每個測試前清空所有資料表
- worker 不自動啟動（`WORKER_ENABLED=false`）

**環境變數必須在匯入 `keyasr` 之前設定**，因為 engine 與 settings 是模組層單例。
"""

from __future__ import annotations

import os
import shutil
import tempfile
import wave
from collections.abc import Iterator
from pathlib import Path
from urllib.parse import urlsplit

# ── 必須在任何 keyasr 匯入之前 ─────────────────────────────────────────
TEST_DATABASE_URL = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+psycopg://keyasr:keyasr@localhost:5432/keyasr_test",
)
os.environ["DATABASE_URL"] = TEST_DATABASE_URL
# 媒體暫存目錄要與開發環境的 ./data/media 隔開，每個測試之間會整個清掉
os.environ.setdefault(
    "MEDIA_ROOT", str(Path(tempfile.gettempdir()) / "keyasr-test-media")
)
# 前端 dist 指向一個不存在的目錄，測試不受本機 `npm run build` 影響
_NO_DIST = Path(tempfile.gettempdir()) / "keyasr-test-no-dist"
shutil.rmtree(_NO_DIST, ignore_errors=True)
os.environ["FRONTEND_DIST_DIR"] = str(_NO_DIST)
os.environ.setdefault("JWT_SECRET", "test-secret-do-not-use-in-production-0123456789")
os.environ["OPENROUTER_KEY_SECRET"] = "uc49ertErTWRWQUXpdjeixh3MYKy_0qv11VP9G1-vQY="
os.environ["WORKER_ENABLED"] = "false"
os.environ["INIT_ADMIN_USERNAME"] = "admin"
os.environ["INIT_ADMIN_PASSWORD"] = "bigdata3.12"
os.environ.setdefault("PRICE_PER_AUDIO_MINUTE_USD", "0.006")
os.environ["TRANSCRIBE_MODEL"] = "microsoft/mai-transcribe-2.5"  # 不受本機 .env 影響
os.environ["PIPELINE_IMPL"] = "fake"  # 測試不打 OpenRouter；真 pipeline 的測試自己 patch
os.environ.setdefault("FAKE_PIPELINE_SECONDS", "0")
os.environ.setdefault("CORS_ORIGINS", "http://localhost:5173")

import pytest  # noqa: E402
import sqlalchemy as sa  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from keyasr.db.session import SessionLocal, engine  # noqa: E402
from keyasr.services.ratelimit import get_limiter  # noqa: E402
from keyasr.settings import REPO_ROOT, settings  # noqa: E402

ALEMBIC_INI = REPO_ROOT / "backend" / "alembic.ini"

TABLES = (
    "admin_audit_log",
    "dictionary_group_terms",
    "dictionary_groups",
    "dictionary_terms",
    "transcript_segments",
    "transcript_speakers",
    "transcription_jobs",
    "refresh_tokens",
    "users",
)

INIT_ADMIN_USERNAME = "admin"
INIT_ADMIN_PASSWORD = "bigdata3.12"
NEW_PASSWORD = "brand-new-password-2026"


def alembic_config() -> Config:
    cfg = Config(str(ALEMBIC_INI))
    cfg.set_main_option("script_location", str(REPO_ROOT / "backend" / "alembic"))
    cfg.set_main_option("sqlalchemy.url", TEST_DATABASE_URL)
    return cfg


def _ensure_database() -> None:
    """測試資料庫不存在就建立（連 `postgres` 維護庫，AUTOCOMMIT）。"""
    parts = urlsplit(TEST_DATABASE_URL)
    db_name = parts.path.lstrip("/")
    admin_url = TEST_DATABASE_URL.replace(f"/{db_name}", "/postgres")

    admin_engine = sa.create_engine(admin_url, isolation_level="AUTOCOMMIT")
    try:
        with admin_engine.connect() as conn:
            exists = conn.execute(
                sa.text("SELECT 1 FROM pg_database WHERE datname = :name"),
                {"name": db_name},
            ).scalar()
            if not exists:
                conn.execute(sa.text(f'CREATE DATABASE "{db_name}"'))
    finally:
        admin_engine.dispose()


@pytest.fixture(scope="session", autouse=True)
def _database() -> Iterator[None]:
    _ensure_database()
    command.upgrade(alembic_config(), "head")
    yield
    engine.dispose()


@pytest.fixture(autouse=True)
def _clean_state() -> Iterator[None]:
    """每個測試開始前清空資料表與速率限制計數。"""
    get_limiter().clear()
    with engine.begin() as conn:
        conn.execute(sa.text(f"TRUNCATE {', '.join(TABLES)} RESTART IDENTITY CASCADE"))
    yield


@pytest.fixture(autouse=True)
def _no_openrouter_network(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """測試不打 OpenRouter：單價一律走環境變數退路（0.006）。"""
    from keyasr.services import openrouter_client, openrouter_keys, pricing

    def _unavailable(*args, **kwargs):
        raise openrouter_client.OpenRouterUnavailable("tests: network disabled")

    monkeypatch.setattr(openrouter_client, "fetch_model_prompt_price", _unavailable)
    monkeypatch.setattr(openrouter_client, "fetch_key_info", _unavailable)
    pricing.clear_cache()
    openrouter_keys.clear_status_cache()
    yield
    pricing.clear_cache()
    openrouter_keys.clear_status_cache()


@pytest.fixture(autouse=True)
def _clean_media() -> Iterator[None]:
    """每個測試都從空的 `MEDIA_ROOT` 開始（jobs / worker / gc 測試會寫檔）。"""
    root = settings.media_root
    shutil.rmtree(root, ignore_errors=True)
    root.mkdir(parents=True, exist_ok=True)
    yield
    shutil.rmtree(root, ignore_errors=True)


@pytest.fixture()
def db() -> Iterator[Session]:
    session = SessionLocal()
    try:
        yield session
    finally:
        session.rollback()
        session.close()


@pytest.fixture()
def client() -> Iterator[TestClient]:
    """有跑 lifespan（因此會 bootstrap 初始管理者）的 TestClient。"""
    from keyasr.main import create_app

    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture()
def bare_client() -> Iterator[TestClient]:
    """沒有 bootstrap 的 client（不進入 lifespan）。"""
    from keyasr.main import create_app

    yield TestClient(create_app())


# ── 常用輔助 ──────────────────────────────────────────────────────────


def login(client: TestClient, username: str, password: str) -> dict:
    resp = client.post(
        "/api/v1/auth/login", json={"username": username, "password": password}
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


def auth_header(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture()
def admin_token(client: TestClient) -> str:
    """初始管理者登入 + 改完密碼（清掉 must_change_password）後的 access token。"""
    tokens = login(client, INIT_ADMIN_USERNAME, INIT_ADMIN_PASSWORD)
    resp = client.post(
        "/api/v1/auth/me/password",
        json={
            "current_password": INIT_ADMIN_PASSWORD,
            "new_password": NEW_PASSWORD,
        },
        headers=auth_header(tokens["access_token"]),
    )
    assert resp.status_code == 204, resp.text
    return login(client, INIT_ADMIN_USERNAME, NEW_PASSWORD)["access_token"]


@pytest.fixture()
def admin_headers(admin_token: str) -> dict[str, str]:
    return auth_header(admin_token)


# ── 一般使用者（jobs / transcripts / worker 測試共用）──────────────────

ALICE_PASSWORD = "alice-password-2026"
BOB_PASSWORD = "bob-password-2026"
CAROL_PASSWORD = "carol-password-2026"
ALICE_KEY = "sk-or-v1-alice-test-key-0001"
BOB_KEY = "sk-or-v1-bob-test-key-0002"


def give_key(username: str, key: str) -> None:
    """直接把 key 加密寫進 DB（不經上游驗證）。"""
    from keyasr.services import openrouter_keys, users as users_service

    session = SessionLocal()
    try:
        user = users_service.find_by_username(session, username)
        assert user is not None
        openrouter_keys.store_key(session, user, key)
        session.commit()
    finally:
        session.close()


def create_user(
    client: TestClient,
    admin_headers: dict[str, str],
    username: str,
    password: str,
    **extra: object,
) -> dict:
    """建立帳號並直接清掉 `must_change_password`（測試不必每次走改密碼流程）。"""
    payload = {
        "username": username,
        "display_name": username.capitalize(),
        "password": password,
        **extra,
    }
    resp = client.post("/api/v1/users", json=payload, headers=admin_headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def user_headers(client: TestClient, username: str, password: str) -> dict[str, str]:
    """登入後把初始密碼換掉（否則 must_change_password 會擋住其他端點）。"""
    tokens = login(client, username, password)
    new_password = f"{password}-changed"
    resp = client.post(
        "/api/v1/auth/me/password",
        json={"current_password": password, "new_password": new_password},
        headers=auth_header(tokens["access_token"]),
    )
    assert resp.status_code == 204, resp.text
    return auth_header(login(client, username, new_password)["access_token"])


def clear_key_for(username: str) -> None:
    """模擬使用者刪掉自己的 key。"""
    from keyasr.services import openrouter_keys, users as users_service

    session = SessionLocal()
    try:
        user = users_service.find_by_username(session, username)
        assert user is not None
        openrouter_keys.clear_key(session, user)
        session.commit()
    finally:
        session.close()


@pytest.fixture()
def alice(client: TestClient, admin_headers: dict) -> dict:
    user = create_user(client, admin_headers, "alice", ALICE_PASSWORD)
    give_key("alice", ALICE_KEY)
    return user


@pytest.fixture()
def alice_headers(client: TestClient, alice: dict) -> dict[str, str]:
    return user_headers(client, "alice", ALICE_PASSWORD)


@pytest.fixture()
def bob(client: TestClient, admin_headers: dict) -> dict:
    user = create_user(client, admin_headers, "bob", BOB_PASSWORD)
    give_key("bob", BOB_KEY)
    return user


@pytest.fixture()
def bob_headers(client: TestClient, bob: dict) -> dict[str, str]:
    return user_headers(client, "bob", BOB_PASSWORD)


@pytest.fixture()
def carol(client: TestClient, admin_headers: dict) -> dict:
    """沒有設定 OpenRouter key 的使用者。"""
    return create_user(client, admin_headers, "carol", CAROL_PASSWORD)


@pytest.fixture()
def carol_headers(client: TestClient, carol: dict) -> dict[str, str]:
    return user_headers(client, "carol", CAROL_PASSWORD)


# ── 測試用媒體檔 ──────────────────────────────────────────────────────

WAV_SECONDS = 3
WAV_FRAMERATE = 8000


def make_wav(seconds: int = WAV_SECONDS) -> bytes:
    """產生一段真的 WAV（靜音），這樣 ffprobe 才讀得出時長。"""
    import io

    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as handle:
        handle.setnchannels(1)
        handle.setsampwidth(2)
        handle.setframerate(WAV_FRAMERATE)
        handle.writeframes(b"\x00\x00" * (WAV_FRAMERATE * seconds))
    return buffer.getvalue()
