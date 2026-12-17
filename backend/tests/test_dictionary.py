"""個人詞彙表、詞彙群組，與 job 的群組快照。"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from conftest import make_wav
from jobs_utils import API, create_job, create_job_request

URL = f"{API}/me/dictionary"


def add(client: TestClient, headers: dict, *items, group_ids=(), status=201) -> dict:
    body_items = [{"term": i} if isinstance(i, str) else i for i in items]
    resp = client.post(
        f"{URL}/terms",
        json={"items": body_items, "group_ids": list(group_ids)},
        headers=headers,
    )
    assert resp.status_code == status, resp.text
    return resp.json()


def make_group(client: TestClient, headers: dict, name: str) -> dict:
    resp = client.post(f"{URL}/groups", json={"name": name}, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


def members(client: TestClient, headers: dict, group_id: str, *term_ids: str, remove=False):
    suffix = "/remove" if remove else ""
    return client.post(
        f"{URL}/groups/{group_id}/terms{suffix}",
        json={"term_ids": list(term_ids)},
        headers=headers,
    )


def groups_of(client: TestClient, headers: dict) -> list[dict]:
    return client.get(f"{URL}/groups", headers=headers).json()["items"]


def terms_of(client: TestClient, headers: dict) -> list[dict]:
    resp = client.get(f"{URL}/terms", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()["items"]


def test_requires_login(client: TestClient) -> None:
    assert client.get(f"{URL}/terms").status_code == 401
    assert client.get(f"{URL}/groups").status_code == 401


def test_v2_bare_routes_are_gone(client: TestClient, alice_headers: dict) -> None:
    assert client.get(URL, headers=alice_headers).status_code in (404, 405)
    assert client.patch(URL, json={"enabled": False}, headers=alice_headers).status_code in (404, 405)


def test_add_with_descriptions_into_group_merges_batch_duplicates(
    client: TestClient, alice_headers: dict
) -> None:
    g = make_group(client, alice_headers, "產品")
    body = add(
        client,
        alice_headers,
        {"term": "KEYPO", "description": "社群聆聽"},
        {"term": "keypo"},
        group_ids=[g["id"]],
    )
    assert len(body["created"]) == 1 and body["existing"] == []
    term = body["created"][0]
    assert term["term"] == "KEYPO" and term["description"] == "社群聆聽"
    assert term["group_ids"] == [g["id"]]
    assert groups_of(client, alice_headers)[0]["term_count"] == 1


def test_add_keeps_input_order(client: TestClient, alice_headers: dict) -> None:
    add(client, alice_headers, "KEYPO")
    add(client, alice_headers, " 意藍資訊 ", "CkipTransformer")
    assert [t["term"] for t in terms_of(client, alice_headers)] == [
        "KEYPO",
        "意藍資訊",
        "CkipTransformer",
    ]


def test_existing_term_joins_group_and_only_fills_empty_description(
    client: TestClient, alice_headers: dict
) -> None:
    g1 = make_group(client, alice_headers, "A")
    g2 = make_group(client, alice_headers, "B")
    first = add(client, alice_headers, "KEYPO", group_ids=[g1["id"]])["created"][0]
    assert first["description"] is None

    body = add(
        client, alice_headers, {"term": "keypo", "description": "產品"}, group_ids=[g2["id"]]
    )
    assert body["created"] == []
    existing = body["existing"][0]
    assert existing["id"] == first["id"] and existing["term"] == "KEYPO"
    assert existing["description"] == "產品"
    assert sorted(existing["group_ids"]) == sorted([g1["id"], g2["id"]])

    body = add(client, alice_headers, {"term": "KEYPO", "description": "別的"})
    assert body["existing"][0]["description"] == "產品"
    assert len(terms_of(client, alice_headers)) == 1


def test_update_term_description_null_clears_and_rename_conflict_is_409(
    client: TestClient, alice_headers: dict
) -> None:
    a, b = add(client, alice_headers, {"term": "KEYPO", "description": "x"}, "意藍")["created"]

    resp = client.patch(f"{URL}/terms/{a['id']}", json={"description": None}, headers=alice_headers)
    assert resp.status_code == 200 and resp.json()["description"] is None

    resp = client.patch(
        f"{URL}/terms/{a['id']}", json={"term": "KEYPO 大數據", "description": "新"}, headers=alice_headers
    )
    body = resp.json()
    assert body["term"] == "KEYPO 大數據" and body["description"] == "新"

    # 只改詞，說明不動
    resp = client.patch(f"{URL}/terms/{a['id']}", json={"term": "KEYPO"}, headers=alice_headers)
    assert resp.json()["description"] == "新"

    resp = client.patch(f"{URL}/terms/{a['id']}", json={"term": "意藍"}, headers=alice_headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "term_taken"
    assert b["term"] == "意藍"


def test_bulk_delete_removes_terms_from_groups(
    client: TestClient, alice_headers: dict
) -> None:
    g = make_group(client, alice_headers, "G")
    a, b = add(client, alice_headers, "a1", "b2", group_ids=[g["id"]])["created"]
    assert groups_of(client, alice_headers)[0]["term_count"] == 2
    resp = client.post(f"{URL}/terms/bulk-delete", json={"ids": [a["id"]]}, headers=alice_headers)
    assert resp.status_code == 204
    assert groups_of(client, alice_headers)[0]["term_count"] == 1
    assert [t["id"] for t in terms_of(client, alice_headers)] == [b["id"]]


def test_group_crud_and_case_insensitive_name_conflict(
    client: TestClient, alice_headers: dict
) -> None:
    g = make_group(client, alice_headers, "Products")
    resp = client.post(f"{URL}/groups", json={"name": "products"}, headers=alice_headers)
    assert resp.status_code == 409 and resp.json()["error"]["code"] == "group_name_taken"

    other = make_group(client, alice_headers, "Apple")
    assert [x["name"] for x in groups_of(client, alice_headers)] == ["Apple", "Products"]

    resp = client.patch(f"{URL}/groups/{g['id']}", json={"name": "apple"}, headers=alice_headers)
    assert resp.status_code == 409
    resp = client.patch(f"{URL}/groups/{g['id']}", json={"name": "Zeta"}, headers=alice_headers)
    assert resp.status_code == 200 and resp.json()["name"] == "Zeta"
    assert client.delete(f"{URL}/groups/{other['id']}", headers=alice_headers).status_code == 204
    assert [x["name"] for x in groups_of(client, alice_headers)] == ["Zeta"]


def test_delete_group_keeps_its_terms(client: TestClient, alice_headers: dict) -> None:
    g = make_group(client, alice_headers, "G")
    add(client, alice_headers, "KEYPO", group_ids=[g["id"]])
    assert client.delete(f"{URL}/groups/{g['id']}", headers=alice_headers).status_code == 204
    terms = terms_of(client, alice_headers)
    assert [t["term"] for t in terms] == ["KEYPO"] and terms[0]["group_ids"] == []


def test_members_add_and_remove_are_idempotent(
    client: TestClient, alice_headers: dict
) -> None:
    g = make_group(client, alice_headers, "G")
    a, b = add(client, alice_headers, "a1", "b2")["created"]
    for _ in range(2):
        resp = members(client, alice_headers, g["id"], a["id"], b["id"], a["id"])
        assert resp.status_code == 200 and resp.json()["term_count"] == 2
    for expected in (1, 1):
        resp = members(client, alice_headers, g["id"], a["id"], remove=True)
        assert resp.status_code == 200 and resp.json()["term_count"] == expected
    assert members(client, alice_headers, g["id"]).json()["term_count"] == 1


def test_foreign_ids_fail_the_whole_batch(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    g = make_group(client, alice_headers, "G")
    mine = add(client, alice_headers, "mine")["created"][0]
    theirs = add(client, bob_headers, "theirs")["created"][0]
    bob_group = make_group(client, bob_headers, "BG")

    resp = members(client, alice_headers, g["id"], mine["id"], theirs["id"])
    assert resp.status_code == 404 and resp.json()["error"]["code"] == "term_not_found"
    assert members(client, alice_headers, g["id"], mine["id"], str(uuid.uuid4()), remove=True).status_code == 404
    assert groups_of(client, alice_headers)[0]["term_count"] == 0

    resp = client.post(
        f"{URL}/terms/bulk-delete", json={"ids": [mine["id"], theirs["id"]]}, headers=alice_headers
    )
    assert resp.status_code == 404 and resp.json()["error"]["code"] == "term_not_found"
    assert len(terms_of(client, alice_headers)) == 1 and len(terms_of(client, bob_headers)) == 1

    # 別人的群組一律 404
    for method, path, kw in (
        ("patch", f"/groups/{bob_group['id']}", {"json": {"name": "x"}}),
        ("delete", f"/groups/{bob_group['id']}", {}),
        ("post", f"/groups/{bob_group['id']}/terms", {"json": {"term_ids": []}}),
    ):
        resp = getattr(client, method)(f"{URL}{path}", headers=alice_headers, **kw)
        assert resp.status_code == 404 and resp.json()["error"]["code"] == "group_not_found"
    resp = client.patch(f"{URL}/terms/{theirs['id']}", json={"term": "x"}, headers=alice_headers)
    assert resp.status_code == 404

    # 新增時指定別人的群組：整批不套用
    resp = client.post(
        f"{URL}/terms",
        json={"items": [{"term": "new"}], "group_ids": [bob_group["id"]]},
        headers=alice_headers,
    )
    assert resp.status_code == 404 and resp.json()["error"]["code"] == "group_not_found"
    assert [t["term"] for t in terms_of(client, alice_headers)] == ["mine"]


def test_limits(client: TestClient, alice_headers: dict) -> None:
    ok = {"term": "a" * 200, "description": "d" * 500}
    assert add(client, alice_headers, ok)["created"]
    for item in ({"term": "a" * 201}, {"term": "x", "description": "d" * 501}, {"term": "  "}):
        resp = client.post(f"{URL}/terms", json={"items": [item]}, headers=alice_headers)
        assert resp.status_code == 422
    assert client.post(f"{URL}/groups", json={"name": "g" * 101}, headers=alice_headers).status_code == 422
    assert client.post(f"{URL}/groups", json={"name": "g" * 100}, headers=alice_headers).status_code == 201


def test_dictionary_is_per_user(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    g = make_group(client, alice_headers, "G")
    add(client, alice_headers, "KEYPO", group_ids=[g["id"]])
    assert terms_of(client, bob_headers) == [] and groups_of(client, bob_headers) == []
    # 不同人可以有同一個詞、同名群組
    add(client, bob_headers, "KEYPO")
    make_group(client, bob_headers, "G")


# ── job 快照 ──────────────────────────────────────────────────────────


def test_group_ids_is_required_on_post_jobs(client: TestClient, alice_headers: dict) -> None:
    resp = client.post(
        f"{API}/jobs",
        json={"original_filename": "a.wav", "mime_type": "audio/wav", "size_bytes": 10},
        headers=alice_headers,
    )
    assert resp.status_code == 422


def test_empty_group_list_means_no_dictionary(client: TestClient, alice_headers: dict) -> None:
    g = make_group(client, alice_headers, "G")
    add(client, alice_headers, "KEYPO", group_ids=[g["id"]])
    job = create_job(client, alice_headers, data=make_wav())["job"]
    assert job["phrases"] == [] and job["dictionary_groups"] == []


def test_snapshot_is_union_in_term_order(client: TestClient, alice_headers: dict) -> None:
    gb = make_group(client, alice_headers, "beta")
    ga = make_group(client, alice_headers, "Alpha")
    unused = make_group(client, alice_headers, "Unused")
    t1, t2, t3, t4 = add(client, alice_headers, "KEYPO", "意藍", "CKIP", "未選")["created"]
    members(client, alice_headers, gb["id"], t3["id"], t1["id"])
    members(client, alice_headers, ga["id"], t1["id"], t2["id"])
    members(client, alice_headers, unused["id"], t4["id"])

    job = create_job(
        client, alice_headers, data=make_wav(), dictionary_group_ids=[gb["id"], ga["id"], gb["id"]]
    )["job"]
    assert job["phrases"] == ["KEYPO", "意藍", "CKIP"]
    assert job["dictionary_groups"] == [
        {"id": ga["id"], "name": "Alpha"},
        {"id": gb["id"], "name": "beta"},
    ]


def test_snapshot_survives_rename_and_delete(client: TestClient, alice_headers: dict) -> None:
    g = make_group(client, alice_headers, "舊名")
    t = add(client, alice_headers, "KEYPO", group_ids=[g["id"]])["created"][0]
    job = create_job(client, alice_headers, data=make_wav(), dictionary_group_ids=[g["id"]])["job"]

    client.patch(f"{URL}/groups/{g['id']}", json={"name": "新名"}, headers=alice_headers)
    client.post(f"{URL}/terms/bulk-delete", json={"ids": [t["id"]]}, headers=alice_headers)
    client.delete(f"{URL}/groups/{g['id']}", headers=alice_headers)

    body = client.get(f"{API}/jobs/{job['id']}", headers=alice_headers).json()
    assert body["phrases"] == ["KEYPO"]
    assert body["dictionary_groups"] == [{"id": g["id"], "name": "舊名"}]


def test_stale_or_foreign_group_is_422(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    mine = make_group(client, alice_headers, "mine")
    gone = make_group(client, alice_headers, "gone")
    foreign = make_group(client, bob_headers, "foreign")
    client.delete(f"{URL}/groups/{gone['id']}", headers=alice_headers)

    resp = create_job_request(
        client, alice_headers, data=make_wav(), dictionary_group_ids=[mine["id"], gone["id"]]
    )
    assert resp.status_code == 422
    err = resp.json()["error"]
    assert err["code"] == "dictionary_group_not_found" and err["details"]["ids"] == [gone["id"]]

    resp = create_job_request(
        client, alice_headers, data=make_wav(), dictionary_group_ids=[foreign["id"]]
    )
    assert resp.status_code == 422 and resp.json()["error"]["details"]["ids"] == [foreign["id"]]


def test_missing_key_is_checked_before_groups(client: TestClient, carol_headers: dict) -> None:
    resp = create_job_request(
        client, carol_headers, data=make_wav(), dictionary_group_ids=[str(uuid.uuid4())]
    )
    assert resp.status_code == 409


def test_more_than_50_terms_are_all_sent(client: TestClient, alice_headers: dict) -> None:
    g = make_group(client, alice_headers, "big")
    add(client, alice_headers, *[f"term{i:03d}" for i in range(60)], group_ids=[g["id"]])
    job = create_job(client, alice_headers, data=make_wav(), dictionary_group_ids=[g["id"]])["job"]
    assert len(job["phrases"]) == 60
    assert job["phrases"][0] == "term000" and job["phrases"][-1] == "term059"
