"""後端提供打包後的前端，以及 client_ip 不再信任 X-Forwarded-For。"""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from starlette.requests import Request

from keyasr.api.deps import client_ip
from keyasr.settings import settings

INDEX = '<!doctype html><html><body><div id="root"></div></body></html>'


@pytest.fixture()
def web(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text(INDEX)
    (dist / "logo.png").write_bytes(b"\x89PNG\r\n\x1a\nfake")
    (dist / "assets" / "app-abc.js").write_text("console.log(1)")
    monkeypatch.setattr(settings, "FRONTEND_DIST_DIR", str(dist))
    settings.__dict__.pop("frontend_dist_dir", None)  # 清掉 cached_property
    from keyasr.main import create_app

    with TestClient(create_app()) as c:
        yield c
    settings.__dict__.pop("frontend_dist_dir", None)


def test_root_and_deep_links_get_index_without_cache(web):
    for path in ("/", "/jobs/123", "/dictionary"):
        r = web.get(path)
        assert r.status_code == 200 and '<div id="root">' in r.text
        assert r.headers["cache-control"] == "no-cache"


def test_root_files_are_served(web):
    r = web.get("/logo.png")
    assert r.status_code == 200
    assert r.headers["content-type"] == "image/png"


def test_assets_are_immutable(web):
    r = web.get("/assets/app-abc.js")
    assert r.status_code == 200
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable"


def test_missing_asset_is_404_not_index(web):
    r = web.get("/assets/old-hash.js")
    assert r.status_code == 404
    assert '<div id="root">' not in r.text


def test_unknown_api_path_is_json_404(web):
    r = web.get("/api/v1/nope")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_api_docs_and_health_are_not_shadowed(web):
    assert web.get("/api/v1/health").json()["status"] == "ok"
    assert web.get("/api/v1/openapi.json").json()["info"]["title"] == "KEYASR API"
    assert "swagger" in web.get("/api/v1/docs").text.lower()


def test_path_traversal_is_blocked(web):
    for path in ("/..%2f..%2fpyproject.toml", "/%2e%2e/%2e%2e/pyproject.toml"):
        r = web.get(path)
        assert "[project]" not in r.text
        assert r.status_code in (200, 404)
        if r.status_code == 200:
            assert '<div id="root">' in r.text


def test_no_dist_means_no_frontend(client):
    assert client.get("/").status_code == 404


def test_client_ip_ignores_x_forwarded_for():
    req = Request(
        {
            "type": "http",
            "headers": [(b"x-forwarded-for", b"1.2.3.4")],
            "client": ("10.0.0.5", 1),
        }
    )
    assert client_ip(req) == "10.0.0.5"


def test_null_byte_path_is_not_a_500(web):
    r = web.get("/a%00b")
    assert r.status_code == 200 and '<div id="root">' in r.text


def test_head_root_has_no_body(web):
    r = web.head("/")
    assert r.status_code == 200
    assert r.content == b""
    assert r.headers["cache-control"] == "no-cache"


@pytest.mark.parametrize("path", ["/api/v1/nope", "/"])
def test_post_on_unknown_path_is_json_404(web, path):
    r = web.post(path)
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_wrong_method_on_api_path_is_json_404(web):
    r = web.get("/api/v1/auth/login")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


def test_cors_preflight_still_answered(web):
    r = web.options(
        "/api/v1/auth/login",
        headers={
            "Origin": "http://localhost:5173",
            "Access-Control-Request-Method": "POST",
        },
    )
    assert r.status_code == 200
    assert r.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_dotfiles_in_dist_root_are_not_served(web, tmp_path):
    (tmp_path / "dist" / ".env").write_text("SECRET=1")
    r = web.get("/.env")
    assert r.status_code == 200 and '<div id="root">' in r.text
    assert "SECRET" not in r.text


def test_proxy_headers_middleware_trusts_whatever_xff_arrives():
    """記錄部署假設：uvicorn 的 ProxyHeadersMiddleware（`--forwarded-allow-ips "*"`）
    會直接採信 X-Forwarded-For 最左邊那筆。所以 host nginx 必須用
    `proxy_set_header X-Forwarded-For $remote_addr;` 覆寫，不能用 `$proxy_add_x_forwarded_for` 追加。"""
    from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

    seen: list[str | None] = []

    async def app(scope, receive, send):
        seen.append(client_ip(Request(scope)))
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    wrapped = ProxyHeadersMiddleware(app, trusted_hosts="*")
    TestClient(wrapped).get("/", headers={"X-Forwarded-For": "1.2.3.4"})  # 不進 lifespan
    assert seen == ["1.2.3.4"]
