"""逐字稿讀取與編輯（API.md §7）。"""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from jobs_utils import API, succeeded_job, upload_queued_job


def transcript_of(client: TestClient, headers: dict, job_id: str, query: str = "") -> dict:
    resp = client.get(f"{API}/jobs/{job_id}/transcript{query}", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


# ── GET /jobs/{id}/transcript ─────────────────────────────────────────


def test_transcript_before_success_is_empty_not_404(
    client: TestClient, alice_headers: dict
) -> None:
    """`status ≠ succeeded` 時回空陣列，前端據 status 決定顯示進度還是逐字稿。"""
    job = upload_queued_job(client, alice_headers)
    body = transcript_of(client, alice_headers, job["id"])
    assert body["status"] == "queued"
    assert body["segments"] == []
    assert body["speakers"] == []
    assert body["total_segments"] == 0
    assert body["duration_ms"] == job["duration_ms"]


def test_transcript_after_success(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    body = transcript_of(client, alice_headers, job["id"])

    assert body["job_id"] == job["id"]
    assert body["status"] == "succeeded"
    assert body["detected_language"] == "zh-TW"
    assert body["total_segments"] == 12
    assert body["limit"] == 500
    assert body["offset"] == 0

    assert [s["label"] for s in body["speakers"]] == [
        "SPEAKER_00",
        "SPEAKER_01",
        "SPEAKER_02",
    ]
    assert [s["seq"] for s in body["speakers"]] == [0, 1, 2]

    first = body["segments"][0]
    assert first["seq"] == 0
    assert first["start_ms"] == 3120
    assert first["end_ms"] == 8940
    assert first["speaker_id"] == body["speakers"][0]["id"]
    assert first["edited_at"] is None
    assert first["edited_by"] is None
    assert 0.9 <= first["confidence"] < 1


def test_transcript_pagination(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    body = transcript_of(client, alice_headers, job["id"], "?limit=5&offset=10")
    assert body["total_segments"] == 12  # 總數不受分頁影響
    assert [s["seq"] for s in body["segments"]] == [10, 11]
    assert body["limit"] == 5
    assert body["offset"] == 10


def test_transcript_not_readable_by_other_users(
    client: TestClient, alice_headers: dict, bob_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    resp = client.get(f"{API}/jobs/{job['id']}/transcript", headers=bob_headers)
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "job_not_found"


# ── PATCH /jobs/{id}/segments/{segment_id} ────────────────────────────


def test_patch_segment_text_and_speaker(
    client: TestClient, alice: dict, alice_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    body = transcript_of(client, alice_headers, job["id"])
    segment = body["segments"][0]
    other_speaker = body["speakers"][1]["id"]

    resp = client.patch(
        f"{API}/jobs/{job['id']}/segments/{segment['id']}",
        json={"text": "今天想跟大家聊一下第三季的進度與風險。", "speaker_id": other_speaker},
        headers=alice_headers,
    )
    assert resp.status_code == 200, resp.text
    updated = resp.json()
    assert updated["text"] == "今天想跟大家聊一下第三季的進度與風險。"
    assert updated["speaker_id"] == other_speaker
    assert updated["start_ms"] == segment["start_ms"]  # 時間戳不變
    assert updated["edited_at"] is not None
    assert updated["edited_by"] == {"id": alice["id"], "display_name": "Alice"}


def test_patch_segment_null_speaker_clears_it(
    client: TestClient, alice_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    segment = transcript_of(client, alice_headers, job["id"])["segments"][0]
    resp = client.patch(
        f"{API}/jobs/{job['id']}/segments/{segment['id']}",
        json={"speaker_id": None},
        headers=alice_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["speaker_id"] is None


def test_patch_segment_rejects_timestamps(
    client: TestClient, alice_headers: dict
) -> None:
    """時間戳不可改（API.md §7.2）。"""
    job = succeeded_job(client, alice_headers)
    segment = transcript_of(client, alice_headers, job["id"])["segments"][0]
    resp = client.patch(
        f"{API}/jobs/{job['id']}/segments/{segment['id']}",
        json={"start_ms": 0, "end_ms": 1},
        headers=alice_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "validation_error"


def test_patch_segment_requires_a_field(
    client: TestClient, alice_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    segment = transcript_of(client, alice_headers, job["id"])["segments"][0]
    resp = client.patch(
        f"{API}/jobs/{job['id']}/segments/{segment['id']}",
        json={},
        headers=alice_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "empty_update"


def test_patch_segment_speaker_must_belong_to_job(
    client: TestClient, alice_headers: dict
) -> None:
    job_a = succeeded_job(client, alice_headers, title="A")
    job_b = succeeded_job(client, alice_headers, title="B")
    segment = transcript_of(client, alice_headers, job_a["id"])["segments"][0]
    foreign = transcript_of(client, alice_headers, job_b["id"])["speakers"][0]["id"]

    resp = client.patch(
        f"{API}/jobs/{job_a['id']}/segments/{segment['id']}",
        json={"speaker_id": foreign},
        headers=alice_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "invalid_speaker"


def test_patch_segment_on_unfinished_job(
    client: TestClient, alice_headers: dict
) -> None:
    job = upload_queued_job(client, alice_headers)
    resp = client.patch(
        f"{API}/jobs/{job['id']}/segments/1",
        json={"text": "x"},
        headers=alice_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "job_not_succeeded"


def test_patch_unknown_segment(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    resp = client.patch(
        f"{API}/jobs/{job['id']}/segments/99999999",
        json={"text": "x"},
        headers=alice_headers,
    )
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "segment_not_found"


# ── POST /jobs/{id}/segments/bulk ─────────────────────────────────────


def test_bulk_update(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    body = transcript_of(client, alice_headers, job["id"])
    speaker = body["speakers"][2]["id"]
    ids = [s["id"] for s in body["segments"][:3]]

    resp = client.post(
        f"{API}/jobs/{job['id']}/segments/bulk",
        json={
            "updates": [
                {"id": ids[0], "text": "第一句改過"},
                {"id": ids[1], "speaker_id": speaker},
                {"id": ids[2], "text": "第三句", "speaker_id": None},
            ]
        },
        headers=alice_headers,
    )
    assert resp.status_code == 200, resp.text
    result = resp.json()
    assert result["updated"] == 3
    assert result["segments"][0]["text"] == "第一句改過"
    assert result["segments"][1]["speaker_id"] == speaker
    assert result["segments"][2]["speaker_id"] is None
    assert all(s["edited_at"] for s in result["segments"])


def test_bulk_update_is_all_or_nothing(
    client: TestClient, alice_headers: dict
) -> None:
    job = succeeded_job(client, alice_headers)
    body = transcript_of(client, alice_headers, job["id"])
    good = body["segments"][0]
    original = good["text"]

    resp = client.post(
        f"{API}/jobs/{job['id']}/segments/bulk",
        json={
            "updates": [
                {"id": good["id"], "text": "這一句不該被寫進去"},
                {"id": 99999999, "text": "不存在"},
                {"id": body["segments"][1]["id"], "speaker_id": str(uuid.uuid4())},
            ]
        },
        headers=alice_headers,
    )
    assert resp.status_code == 422
    failures = resp.json()["error"]["details"]["failures"]
    assert [f["code"] for f in failures] == ["segment_not_found", "invalid_speaker"]
    assert failures[0]["id"] == 99999999

    after = transcript_of(client, alice_headers, job["id"])
    assert after["segments"][0]["text"] == original
    assert after["segments"][0]["edited_at"] is None


def test_bulk_update_limit(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    updates = [{"id": i, "text": "x"} for i in range(201)]
    resp = client.post(
        f"{API}/jobs/{job['id']}/segments/bulk",
        json={"updates": updates},
        headers=alice_headers,
    )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "validation_error"


# ── PATCH /jobs/{id}/speakers/{speaker_id} ────────────────────────────


def test_rename_speaker_and_reset(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    speakers = transcript_of(client, alice_headers, job["id"])["speakers"]

    resp = client.patch(
        f"{API}/jobs/{job['id']}/speakers/{speakers[0]['id']}",
        json={"display_name": "王經理"},
        headers=alice_headers,
    )
    assert resp.status_code == 200
    assert resp.json() == {
        "id": speakers[0]["id"],
        "label": "SPEAKER_00",
        "display_name": "王經理",
        "seq": 0,
    }

    # 改名不會動到任何 segment
    body = transcript_of(client, alice_headers, job["id"])
    assert body["segments"][0]["speaker_id"] == speakers[0]["id"]
    assert body["segments"][0]["edited_at"] is None

    # 傳 null 還原成顯示原始 label
    resp = client.patch(
        f"{API}/jobs/{job['id']}/speakers/{speakers[0]['id']}",
        json={"display_name": None},
        headers=alice_headers,
    )
    assert resp.status_code == 200
    assert resp.json()["display_name"] is None


def test_rename_speaker_duplicate(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    speakers = transcript_of(client, alice_headers, job["id"])["speakers"]
    client.patch(
        f"{API}/jobs/{job['id']}/speakers/{speakers[0]['id']}",
        json={"display_name": "王經理"},
        headers=alice_headers,
    )

    resp = client.patch(
        f"{API}/jobs/{job['id']}/speakers/{speakers[1]['id']}",
        json={"display_name": "王經理"},
        headers=alice_headers,
    )
    assert resp.status_code == 409
    assert resp.json()["error"]["code"] == "duplicate_speaker_name"

    # 與其他語者的 label 撞名也算重複（display_name ?? label）
    resp = client.patch(
        f"{API}/jobs/{job['id']}/speakers/{speakers[1]['id']}",
        json={"display_name": "SPEAKER_02"},
        headers=alice_headers,
    )
    assert resp.status_code == 409


def test_rename_unknown_speaker(client: TestClient, alice_headers: dict) -> None:
    job = succeeded_job(client, alice_headers)
    resp = client.patch(
        f"{API}/jobs/{job['id']}/speakers/{uuid.uuid4()}",
        json={"display_name": "誰"},
        headers=alice_headers,
    )
    assert resp.status_code == 404
    assert resp.json()["error"]["code"] == "speaker_not_found"
