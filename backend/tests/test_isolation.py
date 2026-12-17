"""Jobs and transcripts are owner-only; admins get no exception (spec §6.4)."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conftest import make_wav
from jobs_utils import API, OCTET, create_job, succeeded_job

ZERO_UUID = "00000000-0000-0000-0000-000000000000"

# (method, path, request kwargs): a minimal VALID body per route so the request
# passes validation and actually reaches the ownership check.
OTHER_USER_ROUTES = [
    ("get", "/jobs/{id}", {}),
    ("patch", "/jobs/{id}", {"json": {"title": "x"}}),
    ("post", "/jobs/{id}/retry", {}),
    ("post", "/jobs/{id}/cancel", {}),
    ("delete", "/jobs/{id}", {}),
    ("put", "/jobs/{id}/chunks/0", {"content": b"x", "headers": OCTET}),
    ("post", "/jobs/{id}/complete", {"json": {}}),
    ("delete", "/jobs/{id}/upload", {}),
    ("get", "/jobs/{id}/transcript", {}),
    ("patch", "/jobs/{id}/segments/1", {"json": {"text": "x"}}),
    ("post", "/jobs/{id}/segments/bulk", {"json": {"updates": [{"id": 1, "text": "x"}]}}),
    ("patch", f"/jobs/{{id}}/speakers/{ZERO_UUID}", {"json": {"display_name": "x"}}),
    ("get", "/jobs/{id}/export?format=md", {}),
]


@pytest.fixture
def alice_job(client: TestClient, alice_headers: dict) -> dict:
    return succeeded_job(client, alice_headers)


@pytest.mark.parametrize("who", ["bob_headers", "admin_headers"])
@pytest.mark.parametrize("method,path,kwargs", OTHER_USER_ROUTES)
def test_other_users_get_404(
    request, client: TestClient, alice_job: dict, who: str, method: str, path: str, kwargs: dict
) -> None:
    headers = dict(request.getfixturevalue(who))
    kwargs = dict(kwargs)
    headers.update(kwargs.pop("headers", {}))
    resp = getattr(client, method)(
        API + path.format(id=alice_job["id"]), headers=headers, **kwargs
    )
    assert (resp.status_code, resp.json()["error"]["code"]) == (404, "job_not_found")


def test_ownership_404_wins_over_missing_key_409(
    client: TestClient, alice_job: dict, carol_headers: dict
) -> None:
    for path in ("/jobs/{id}/retry", "/jobs/{id}/complete"):
        resp = client.post(
            API + path.format(id=alice_job["id"]), headers=carol_headers, json={}
        )
        assert (resp.status_code, resp.json()["error"]["code"]) == (404, "job_not_found")


def test_list_shows_only_own_jobs_and_ignores_owner_param(
    client: TestClient, alice: dict, alice_headers: dict, bob_headers: dict, admin_headers: dict
) -> None:
    create_job(client, alice_headers, data=make_wav())
    create_job(client, alice_headers, data=make_wav())
    create_job(client, bob_headers, data=make_wav())

    assert client.get(f"{API}/jobs", headers=alice_headers).json()["total"] == 2
    assert client.get(f"{API}/jobs", headers=bob_headers).json()["total"] == 1
    assert client.get(f"{API}/jobs", headers=admin_headers).json()["total"] == 0
    body = client.get(f"{API}/jobs?owner_id={alice['id']}", headers=bob_headers).json()
    assert body["total"] == 1


def test_status_skips_other_users_ids(
    client: TestClient, alice_job: dict, bob_headers: dict, alice_headers: dict
) -> None:
    url = f"{API}/jobs/status?ids={alice_job['id']}"
    assert client.get(url, headers=bob_headers).json()["items"] == []
    assert len(client.get(url, headers=alice_headers).json()["items"]) == 1
