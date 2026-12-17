# KEYASR — API 設計

**版本：** 2026-12-17（AcuPinchure Edition）・ **框架：** FastAPI（Python 3.12 / uv）・ **基底路徑：** `/api/v1`

本文件是 `docs/FEATURE.md` 的 HTTP 合約。每個人自帶 OpenRouter key（§15），沒有伺服器共用 key，也沒有額度系統。資料模型見 `docs/backend/DB.md`，前端版面見 `docs/frontend/LAYOUT.md`。Job 狀態機定義在 `DB.md` §3，三份文件共用。

---

## 1. 全域約定

| 項目 | 約定 |
| --- | --- |
| 基底路徑 | `/api/v1`。所有路徑皆以此為前綴，下文省略。 |
| 內容型態 | `application/json; charset=utf-8`，唯二例外是分塊上傳（`application/octet-stream`）與匯出（`text/markdown`）。 |
| 時間 | ISO 8601、UTC、帶 `Z`，例如 `2026-09-17T07:04:12.318Z`。 |
| 音訊時間軸 | 一律毫秒整數（`start_ms` / `end_ms` / `duration_ms`），**不用秒、不用浮點數**。 |
| 金額 | JSON 字串而非 number，例如 `"12.480000"`。避免 IEEE 754 在 JS 端把 `0.1 + 0.2` 變成 `0.30000000000000004`。 |
| 識別碼 | UUID v4 字串；僅 `segment.id` 是 64 位元整數（見 `DB.md` §4.5）。 |
| 命名 | JSON 欄位一律 `snake_case`，與資料庫欄位同名。 |
| 未知欄位 | 請求中的未知欄位一律拒絕（`422`），不靜默忽略。 |

### 1.1 分頁

所有列表端點共用：

```
?page=1&page_size=20        # page 從 1 起算，page_size 上限 100
```

```jsonc
{
  "items": [ /* ... */ ],
  "total": 137,
  "page": 1,
  "page_size": 20
}
```

唯一例外是 `GET /jobs/{id}/transcript`，因為單份逐字稿可能有上千句，改用 `limit` / `offset`（見 §7.1）。

### 1.2 排序與搜尋

```
?sort=created_at&order=desc     # sort 的可用值由各端點列出，order ∈ {asc, desc}
?q=會議紀錄                      # 子字串比對，最少 2 個字元（見 DB.md §4.5）
```

`q` 少於 2 個字元時回 `422` 而非靜默忽略 — 否則使用者打一個字看到全部結果會以為搜尋壞了。

---

## 2. 認證

**機制：** JWT，access + refresh 雙 token，refresh 輪替。

| Token | 存活 | 攜帶方式 | 入庫 |
| --- | --- | --- | --- |
| `access_token` | 15 分鐘 | `Authorization: Bearer <token>` | 否（無狀態） |
| `refresh_token` | 14 天 | 請求主體 | 是，存 SHA-256（`DB.md` §4.2） |

Access token 的 payload：

```jsonc
{
  "sub": "3f2b...",        // user id
  "role": "admin",         // 前端用來決定是否顯示管理選單；後端一律重新查庫驗證
  "jti": "9c1d...",
  "iat": 1789632000,
  "exp": 1789632900
}
```

> **`role` 在 token 裡只是給前端省一次 round-trip 用的提示。** 後端每個受保護端點都必須重新從資料庫讀取使用者的 `role` 與 `is_active`，否則管理者把某人降級或停用後，對方手上那張還沒過期的 access token 仍可通行最多 15 分鐘。這就是 access token 存活設為 15 分鐘的原因。

### 2.1 `POST /auth/login`

無需認證。

```jsonc
// 請求
{ "username": "richard", "password": "……" }
```

```jsonc
// 200
{
  "access_token": "eyJhbGciOi…",
  "refresh_token": "v1.8f3c…",
  "token_type": "bearer",
  "expires_in": 900,
  "user": {
    "id": "3f2b…",
    "username": "richard",
    "display_name": "Richard Lee",
    "role": "admin",
    "must_change_password": false
  }
}
```

| 狀態 | 條件 |
| --- | --- |
| `401 invalid_credentials` | 帳號不存在或密碼錯誤 — **兩者回同一個錯誤**，不透露帳號是否存在 |
| `403 account_disabled` | 帳號存在且密碼正確，但 `is_active = false` |
| `429 too_many_attempts` | 同一 `username` 或同一來源 IP 在 15 分鐘內失敗 10 次 |

密碼比對即使在帳號不存在時也要執行一次假的 Argon2 驗證，否則回應時間差會洩漏帳號是否存在。

### 2.2 `POST /auth/refresh`

無需 access token。

```jsonc
// 請求
{ "refresh_token": "v1.8f3c…" }
```

回應格式同 `/auth/login`。舊的 refresh token 立即失效。

| 狀態 | 條件 |
| --- | --- |
| `401 invalid_refresh_token` | 查無此 token、已過期，或其 `revoked_at` 已設 |
| `401 token_reuse_detected` | 收到**已被撤銷**的 token — 視為憑證外洩，整個 `family_id` 全數撤銷，使用者需重新登入 |

### 2.3 `POST /auth/logout`

撤銷當前的 refresh token。`204 No Content`。Access token 不受影響，會自行過期。

### 2.4 `GET /auth/me`

```jsonc
// 200
{
  "id": "3f2b…",
  "username": "richard",
  "email": null,
  "display_name": "Richard Lee",
  "role": "admin",
  "is_active": true,
  "must_change_password": false,
  "last_login_at": "2026-09-17T06:58:01.000Z",
  "created_at": "2026-09-01T02:11:44.000Z",
  "openrouter_key": { "configured": true, "hint": "sk-or-v1-…3f9a" }
}
```

`openrouter_key` 只回「有沒有設定」與遮罩後的 `hint`（前 9 字元 + `…` + 末 4 字元），讓前端不必另打一次就能決定要不要擋上傳；**完整的 key 永遠不會回給前端**（§15）。`configured = false` 時 `hint` 為 `null`。

### 2.5 `PATCH /auth/me`

```jsonc
{ "display_name": "Richard", "email": "richard@example.com" }
```

兩個欄位皆選填。使用者**不能**改自己的 `role` 或 `is_active`。

### 2.6 `POST /auth/me/password`

```jsonc
{ "current_password": "……", "new_password": "……" }
```

成功後撤銷該使用者**所有**的 refresh token（含當前這個），回 `204`，前端導向登入頁。新密碼最少 12 字元。成功時一併把 `must_change_password` 設為 `false`。

`401 invalid_credentials` — `current_password` 不符。

> **`must_change_password = true` 時的特例：** 除了 `GET /auth/me`、`POST /auth/me/password` 與 `POST /auth/logout`，所有端點回 `403 password_change_required`。這涵蓋了初始管理者第一次登入的情境（`DB.md` §7）。

---

## 3. 錯誤格式

所有 4xx / 5xx 共用：

```jsonc
{
  "error": {
    "code": "dictionary_group_not_found",
    "message": "找不到指定的詞彙群組。",
    "details": {
      "ids": ["5c0e…"]
    }
  }
}
```

| 欄位 | 用途 |
| --- | --- |
| `code` | 穩定的機器可讀字串，**前端據此分支**。新增 code 不算破壞性變更，改既有 code 算。 |
| `message` | 繁體中文，可直接顯示給使用者。不含堆疊、不含內部路徑。 |
| `details` | 選填。結構依 `code` 而定，供前端組出更精確的訊息。 |

| HTTP | 用途 |
| --- | --- |
| `400` | 請求語意錯誤（例如分塊索引超出範圍） |
| `401` | 未認證或憑證失效 |
| `403` | 已認證但權限不足（非管理者存取管理端點、需要改密碼） |
| `404` | 資源不存在或已軟刪除 |
| `409` | 與當前狀態衝突（對已完成的 job 重試、上傳已結束的 job） |
| `413` | 檔案超過 `MAX_UPLOAD_BYTES` |
| `415` | 不支援的媒體型態 |
| `422` | 欄位驗證失敗（FastAPI / Pydantic 預設，統一包裝成上述格式） |
| `429` | 速率限制 |
| `502` | 上游（OpenRouter）暫時無法連線（`upstream_unavailable`，見 §15） |
| `503` | 暫存磁碟空間不足，暫時無法接受新上傳 |

**沒有 `402`。** 後端不再做額度檢查；錢不夠是 OpenRouter 在轉檔時才會告訴我們的事，以 job 的失敗原因呈現（§6.2 的 `insufficient_credits` / `key_limit_exceeded`）。

**API 路徑的 404。** 任何 `/api/...` 下沒有對應路由的路徑，或對 API 路徑使用不支援的方法，一律回 JSON `404 not_found`（`{"error": {"code": "not_found", …}}`），不會落到前端的 SPA。後端同時提供打包後的前端：`GET` / `HEAD` 非 `/api` 開頭的路徑回 `index.html`（或 dist 根目錄的實體檔），缺少的 `/assets/*` 回 `404`。

---

## 4. 使用者與帳號（管理者）

本節所有端點需要 `role = admin`，否則 `403 forbidden`。

### 4.1 `GET /users`

```
?q=&role=admin|user&is_active=true|false&sort=created_at|username|job_count&order=desc&page=1&page_size=20
```

```jsonc
// 200
{
  "items": [
    {
      "id": "7a1e…",
      "username": "alice",
      "email": "alice@example.com",
      "display_name": "Alice Chen",
      "role": "user",
      "is_active": true,
      "job_count": 14,
      "openrouter_key_configured": true,
      "last_login_at": "2026-09-16T23:40:12.000Z",
      "created_at": "2026-09-02T01:00:00.000Z"
    }
  ],
  "total": 8, "page": 1, "page_size": 20
}
```

### 4.2 `POST /users`

```jsonc
{
  "username": "alice",
  "display_name": "Alice Chen",
  "email": "alice@example.com",
  "password": "……",
  "role": "user"
}
```

`email` 與 `role` 選填（`role` 預設 `user`）。新帳號一律 `must_change_password = true`，且尚未設定 OpenRouter key，第一次登入後要自己到設定頁填。

回 `201` + 使用者物件。`409 username_taken` / `409 email_taken`。

### 4.3 `GET /users/{id}` ・ `PATCH /users/{id}`

```jsonc
// PATCH，所有欄位選填
{
  "display_name": "Alice C.",
  "email": "alice@example.com",
  "role": "admin",
  "is_active": false
}
```

管理者看不到、也不能設定別人的 OpenRouter key；使用者物件只帶 `openrouter_key_configured`。

**管理者不能把自己降級或停用。** 否則系統可能落入零管理者的狀態。回 `409 cannot_demote_self` / `409 cannot_disable_self`。

同理，把最後一位啟用中的管理者降級或停用也回 `409 last_admin`。

### 4.4 `POST /users/{id}/password`

```jsonc
{ "new_password": "……" }
```

管理者重設他人密碼，不需要對方的舊密碼。成功後：撤銷該使用者所有 refresh token、設 `must_change_password = true`、回 `204`。對方已存的 OpenRouter key 不會被清除。

### 4.5 `DELETE /users/{id}`

**停用，不是刪除。** 等同 `PATCH` 設 `is_active = false`，並撤銷其所有 refresh token。回 `204`。

不做實體刪除的原因是 `transcription_jobs.owner_id` 為 `ON DELETE RESTRICT`（`DB.md` §4.3）— 逐字稿是永久資料，必須留著它的擁有者。

---

## 5. 上傳

**流程：** 建立 job → 分塊上傳 → 完成。分三步是因為影音檔可能數百 MB 到數 GB，單次 `multipart/form-data` 會同時撞上反向代理的主體大小上限與「網路一斷就要整份重來」。

```
POST   /jobs                        建立 job，回分塊參數        → awaiting_upload
PUT    /jobs/{id}/chunks/{index}    上傳第 index 塊（可重送）
POST   /jobs/{id}/complete          校驗 → probe → 精算預估 → 入佇列 → queued
DELETE /jobs/{id}/upload            中止上傳                    → canceled
```

### 5.1 `POST /jobs`

```jsonc
{
  "original_filename": "2026-09-17 部門會議.mp4",
  "mime_type": "video/mp4",
  "size_bytes": 734003200,
  "title": "九月部門會議",
  "language_hint": "zh-TW",
  "transcribe_style": "verbatim",
  "dictionary_group_ids": ["5c0e…", "91ab…"]
}
```

`dictionary_group_ids` **必填**：選好的詞彙群組 id 陣列，空陣列 `[]` 代表明確選「不使用詞彙表」；欄位缺漏回 `422`。後端取所選群組的詞做**聯集**（不分大小寫去重、依詞的建立順序排列，**不限詞數**）寫入 job 的 `phrases`，並把群組當下的 `{id, name}` 快照寫入 `dictionary_groups`（見 §6.2、`DB.md` §4.3）。重試沿用同一份快照。

`title` 省略時取 `original_filename` 去副檔名。`language_hint` 省略或為 `null` 代表交給模型自動偵測。
`transcribe_style` 為 `"verbatim"`（預設，照實逐字）或 `"clean"`（移除贅字），存在 job 上，重試沿用；job 物件也帶回這個欄位。

此步驟會把 §5.5 的**粗估值寫入 `estimated_cost_usd`**，只是給使用者看的提示，**不會擋下轉檔**。`POST /jobs/{id}/complete` 會用 probe 出的真實時長覆寫它。

```jsonc
// 201
{
  "job": { /* 見 §6.2 的 job 物件 */ },
  "upload": {
    "chunk_size": 8388608,
    "chunk_count": 88,
    "received_chunks": [],
    "expires_at": "2026-09-18T07:04:12.000Z"
  }
}
```

| 狀態 | 條件 |
| --- | --- |
| `409 openrouter_key_missing` | 使用者尚未設定 OpenRouter key（§15） |
| `422 dictionary_group_not_found` | `dictionary_group_ids` 中有任一個不存在或不屬於自己；`details.ids` 列出有問題的 id |
| `413 file_too_large` | `size_bytes > MAX_UPLOAD_BYTES` |
| `415 unsupported_media_type` | `mime_type` 不在 `ALLOWED_MIME_TYPES` 內 |
| `503 storage_unavailable` | `MEDIA_ROOT` 可用空間低於 `size_bytes` 的兩倍 |

### 5.2 `PUT /jobs/{id}/chunks/{index}`

```
PUT /api/v1/jobs/3f2b…/chunks/17
Content-Type: application/octet-stream
Content-Length: 8388608

<raw bytes>
```

```jsonc
// 200
{
  "received_chunks": 18,
  "chunk_count": 88,
  "received_bytes": 150994944,
  "size_bytes": 734003200
}
```

**冪等。** 重送同一個 `index` 會覆寫該塊並回相同結果，不會重複累加 `received_bytes`。這正是分塊上傳的重點 — 網路中斷後，前端讀 `GET /jobs/{id}` 的 `upload.received_chunks`，只補缺的塊。

**分塊可亂序、可併發。** 建議前端同時開 3 條連線。最後一塊的長度是 `size_bytes % chunk_size`，其餘必須恰好等於 `chunk_size`，否則 `400 invalid_chunk_size`。

| 狀態 | 條件 |
| --- | --- |
| `400 invalid_chunk_index` | `index` 超出 `[0, chunk_count)` |
| `400 invalid_chunk_size` | 長度與該塊應有的長度不符 |
| `409 upload_closed` | Job 已不在 `awaiting_upload` 狀態 |
| `410 upload_expired` | 已超過 `upload.expires_at` |

### 5.3 `POST /jobs/{id}/complete`

```jsonc
{ "checksum_sha256": "e3b0c44298fc1c149afbf4c8996fb924…" }
```

`checksum_sha256` 選填但**強烈建議**。伺服器端先確認使用者已設定 key，再依序執行：

1. 確認所有分塊都已收到，否則 `400 incomplete_upload`（`details.missing_chunks` 列出缺的索引）。
2. 若提供了 checksum，比對整檔 SHA-256，不符則 `400 checksum_mismatch` 並刪除暫存檔。
3. 用 `ffprobe` 取出 `duration_ms`；無法解析則 `400 unreadable_media`。
4. 依 `duration_ms` 精算 `estimated_cost_usd`（`DB.md` §5.2）。
5. 轉 `queued`、設 `queued_at`。

未設定 OpenRouter key 時回 `409 openrouter_key_missing`，job 維持 `awaiting_upload`、分塊都還在；到設定頁填好 key 後可再按一次完成。

```jsonc
// 200 — 回完整 job 物件，此時 status 已是 queued
{ "id": "3f2b…", "status": "queued", "duration_ms": 4521000, "estimated_cost_usd": "2.280000", … }
```

**第 3 步的 probe 是硬性需求。** 沒有真實時長就無法精算預估金額，而粗估與實際可以差上好幾倍（想想 4K 影片與 mp3 的位元率差距）。

### 5.4 `DELETE /jobs/{id}/upload`

中止上傳：刪除暫存檔，job 轉 `canceled`。回 `204`。

只對 `awaiting_upload` 有效，其他狀態回 `409 upload_closed`。

### 5.5 預估金額（僅提示）

| 階段 | 依據 | 精度 | 用途 |
| --- | --- | --- | --- |
| `POST /jobs` | `size_bytes ÷ ESTIMATE_BITRATE_KBPS` | 粗略，可能差數倍 | 上傳前先讓使用者看到大概金額 |
| `POST /jobs/{id}/complete` | `ffprobe` 取得的 `duration_ms` | 準確 | 覆寫 `estimated_cost_usd` |
| `POST /jobs/{id}/retry` | 沿用 `duration_ms` | 準確 | 重新估算 |

單價取自 `GET /pricing`（§16），取不到時用 `PRICE_PER_AUDIO_MINUTE_USD`。**預估只是提示，不會擋住轉檔**；最後是否放行由 OpenRouter 決定（key 沒餘額或上限用完時 job 以 `insufficient_credits` / `key_limit_exceeded` 失敗，可儲值後重試）。實際成本以上游回應的 `usage.cost` 加總為準（`DB.md` §5）。

---

## 6. Job

### 6.1 `GET /jobs`

```
?status=&q=&sort=created_at|title|duration_ms|actual_cost_usd&order=desc&page=1&page_size=20
```

**只列出自己的 job，管理者也一樣。** 沒有 `owner_id` 參數（多給也會被忽略）。逐字稿只有擁有者看得到：所有 `/jobs/**` 端點（含上傳、逐字稿、語者、匯出）對別人的 job 一律回 `404 job_not_found`，與「不存在」無法區分，避免透過 id 猜出別人的 job 是否存在。

`status` 可重複出現以表示聯集：`?status=queued&status=processing`。

```jsonc
// 200
{
  "items": [ /* job 物件陣列 */ ],
  "total": 137, "page": 1, "page_size": 20
}
```

### 6.2 `GET /jobs/{id}`

```jsonc
// 200
{
  "id": "3f2b…",
  "title": "九月部門會議",
  "status": "processing",
  "progress_pct": 62,
  "progress_stage": "diarizing",

  "owner": { "id": "7a1e…", "username": "alice", "display_name": "Alice Chen" },

  "original_filename": "2026-09-17 部門會議.mp4",
  "mime_type": "video/mp4",
  "size_bytes": 734003200,
  "duration_ms": 4521000,
  "language_hint": "zh-TW",
  "detected_language": "zh-TW",

  "phrases": ["KEYPO", "意藍"],
  "dictionary_groups": [{ "id": "5c0e…", "name": "產品名稱" }],
  "transcribe_style": "verbatim",

  "model": "microsoft/mai-transcribe-2.5",
  "estimated_cost_usd": "0.150000",
  "actual_cost_usd": null,

  "speaker_count": null,
  "segment_count": null,

  "media_available": true,
  "can_retry": false,
  "error": null,

  "upload": null,

  "queued_at": "2026-09-17T07:10:33.000Z",
  "started_at": "2026-09-17T07:10:35.000Z",
  "finished_at": null,
  "created_at": "2026-09-17T07:04:12.000Z",
  "updated_at": "2026-09-17T07:18:02.000Z"
}
```

| 衍生欄位 | 定義 |
| --- | --- |
| `media_available` | `storage_path IS NOT NULL`。前端據此決定是否顯示重試鍵。 |
| `can_retry` | `status = 'failed' AND media_available`。前端只需看這一個布林值。 |
| `error` | 失敗時為 `{ "code": "…", "message": "…" }`，否則 `null`。 |
| `upload` | 僅 `status = 'awaiting_upload'` 時出現，其餘狀態為 `null`。 |
| `phrases` | 建立 job 當下所選群組的詞（聯集、不分大小寫去重）。 |
| `dictionary_groups` | 建立 job 當下所選群組的快照 `[{id, name}]`；群組之後改名或刪除都不影響。「不使用詞彙表」為空陣列。v2 遺留的 job 可能 `dictionary_groups` 為空但 `phrases` 非空。 |
| `actual_cost_usd` | 成功時為各片 `usage.cost` 的總和。**失敗的 job 也可能有值**：多片音訊在第 N 片被 OpenRouter 拒絕時，前 N−1 片已經付費，這筆已發生的花費會寫進來。 |

`status = 'failed'` 時的 `error.code`：

| code | 意義 | 可重試 |
| --- | --- | :---: |
| `upstream_error` | OpenRouter 回錯或逾時 | ✓ |
| `unreadable_media` | 媒體檔無法解碼 | ✗ |
| `worker_lost` | Worker 在處理途中消失（多半是服務重啟，見 `DB.md` §6） | ✓ |
| `internal_error` | 其他未預期例外 | ✓ |
| `openrouter_key_missing` | 擁有者尚未設定 OpenRouter key（花錢之前就擋下） | ✓ |
| `openrouter_key_invalid` | 上游回 `401`：key 無效或已被撤銷，到設定頁更換 | ✓ |
| `insufficient_credits` | 上游回 `402`：OpenRouter 帳戶餘額不足，儲值後按重試 | ✓ |
| `key_limit_exceeded` | 上游回 `403`：這把 key 的額度上限已用完，到 OpenRouter 調高上限後按重試 | ✓ |

這四個 key 相關的失敗都是可重試的（媒體仍在保留期內時）。`error.message` 保留上游回應的前 300 字，因為 `403` 偶爾是別的原因（審核、區域限制），使用者仍要看得到真正的訊息。Job 一律使用**擁有者**的 key 執行，不會用別人的。

### 6.3 `GET /jobs/status`

```
GET /api/v1/jobs/status?ids=3f2b…,8c1d…,a7e0…
```

```jsonc
// 200
{
  "items": [
    { "id": "3f2b…", "status": "processing", "progress_pct": 62, "progress_stage": "diarizing", "updated_at": "…" },
    { "id": "8c1d…", "status": "succeeded",  "progress_pct": 100, "progress_stage": null, "updated_at": "…" }
  ]
}
```

**列表頁與結果頁的輪詢專用端點。** 回傳的欄位刻意極少，這樣每 3 秒一次的輪詢不會反覆傳輸標題、擁有者、媒體中繼資料。`ids` 上限 100 個。

查無或已軟刪除的 id 靜默略過，不回 `404` — 輪詢期間有人刪了某筆 job 不該讓整批查詢失敗。

> **路由宣告順序：`GET /jobs/status` 必須寫在 `GET /jobs/{id}` 之前。**
> FastAPI 依宣告順序比對路徑，若 `/jobs/{id}` 先註冊，`status` 會被當成 `job_id` 去解析 UUID，端點回 `422` 而不是預期的結果。這類錯誤只在執行期才會出現，測試要涵蓋。

### 6.4 `PATCH /jobs/{id}`

```jsonc
{ "title": "九月部門會議（定稿）" }
```

目前只開放 `title`。回完整 job 物件。

### 6.5 `POST /jobs/{id}/retry`

重新入佇列。`status` 轉回 `queued`、`attempt_count` 累加、清空 `error_code` / `error_message`。

| 狀態 | 條件 |
| --- | --- |
| `409 not_retryable` | `status ≠ 'failed'` |
| `409 media_unavailable` | 媒體檔已被清除（超過 `RETRY_WINDOW_HOURS`），無從重跑 |
| `409 openrouter_key_missing` | 使用者尚未設定 OpenRouter key（§15） |

### 6.6 `POST /jobs/{id}/cancel`

對 `queued` 的 job：直接轉 `canceled`。
對 `processing` 的 job：設取消旗標，worker 在下一個檢查點停止並轉 `canceled`；端點立即回 `202 Accepted`，不等 worker。

兩種情況都會刪除暫存媒體檔。終態的 job 回 `409 already_finished`。

### 6.7 `DELETE /jobs/{id}`

**軟刪除** — 設 `deleted_at`，列表與查詢從此看不到，逐字稿與成本紀錄仍留在資料庫。回 `204`。

權限：只有擁有者本人（別人的 job 是 `404`，見 §6.1）。

---

## 7. 逐字稿

### 7.1 `GET /jobs/{id}/transcript`

```
?limit=500&offset=0
```

```jsonc
// 200
{
  "job_id": "3f2b…",
  "status": "succeeded",
  "detected_language": "zh-TW",
  "duration_ms": 4521000,

  "speakers": [
    { "id": "b2c4…", "label": "SPEAKER_00", "display_name": "王經理", "seq": 0 },
    { "id": "d8e1…", "label": "SPEAKER_01", "display_name": null,     "seq": 1 },
    { "id": "f0a7…", "label": "SPEAKER_02", "display_name": null,     "seq": 2 }
  ],

  "segments": [
    {
      "id": 100241,
      "seq": 0,
      "start_ms": 3120,
      "end_ms": 8940,
      "speaker_id": "b2c4…",
      "text": "今天想跟大家聊一下第三季的進度。",
      "confidence": 0.94,
      "edited_at": null
    }
  ],

  "total_segments": 1183,
  "limit": 500,
  "offset": 0
}
```

`speakers` **每次都回完整清單**（不分頁）— 一份逐字稿的語者通常個位數，而每一句的渲染都需要查對應的語者。

`display_name` 為 `null` 時前端顯示 `label`。不要在建立時就把 `label` 複製到 `display_name`，否則無法區分「使用者改過名」與「還沒改」。

`status ≠ 'succeeded'` 時 `segments` 為空陣列，不回 `404` — 前端據 `status` 決定顯示進度視圖還是逐字稿。

### 7.2 `PATCH /jobs/{id}/segments/{segment_id}`

```jsonc
{ "text": "今天想跟大家聊一下第三季的進度與風險。", "speaker_id": "d8e1…" }
```

兩個欄位皆選填，至少要有一個。`speaker_id` 傳 `null` 代表移除語者標註。

```jsonc
// 200 — 回更新後的 segment
{ "id": 100241, "seq": 0, "start_ms": 3120, "end_ms": 8940,
  "speaker_id": "d8e1…", "text": "…", "confidence": 0.94,
  "edited_at": "2026-09-17T08:22:10.000Z",
  "edited_by": { "id": "7a1e…", "display_name": "Alice Chen" } }
```

**時間戳不可改。** `start_ms` / `end_ms` 是模型對齊音訊的結果，手動調整沒有校驗基準，且媒體檔已被刪除、無從驗證。傳入這兩個欄位回 `422`。

`409 job_not_succeeded` — job 尚未完成，無逐字稿可編輯（與 §8.1 用同一個 code 與狀態碼）。

### 7.3 `POST /jobs/{id}/segments/bulk`

```jsonc
{
  "updates": [
    { "id": 100241, "text": "…" },
    { "id": 100242, "speaker_id": "b2c4…" },
    { "id": 100243, "text": "…", "speaker_id": null }
  ]
}
```

單次上限 200 筆。**整批在同一個交易內處理** — 任一筆失敗則全部回滾，回 `422` 並在 `details.failures` 指出出錯的 `id` 與原因。

前端用途：使用者連續編輯多句時把變更合併後送出，而不是每次 blur 都發一個請求。也用於「把這幾句全部改成某位語者」這種批次操作。

```jsonc
// 200
{ "updated": 3, "segments": [ /* 更新後的 segment 陣列 */ ] }
```

### 7.4 `PATCH /jobs/{id}/speakers/{speaker_id}`

```jsonc
{ "display_name": "王經理" }
```

傳 `null` 代表還原成顯示原始 `label`。

**這是一次 `UPDATE`，不會動到任何 segment。** 語者改名之所以便宜，正是因為 segment 存的是 `speaker_id` 而非語者名字（`DB.md` §1 第 3 點）。

`409 duplicate_speaker_name` — 同一個 job 內已有同名語者。刻意擋掉，否則逐字稿裡出現兩個「王經理」，讀的人無從分辨。

---

## 8. 匯出

### 8.1 `GET /jobs/{id}/export`

```
?format=md
```

```
200 OK
Content-Type: text/markdown; charset=utf-8
Content-Disposition: attachment; filename*=UTF-8''%E4%B9%9D%E6%9C%88%E9%83%A8%E9%96%80%E6%9C%83%E8%AD%B0.md
```

`format` 目前只接受 `md`，其他值回 `422`。參數保留是為了日後加上 `srt` / `vtt` 時不必改路徑。

`409 job_not_succeeded` — 只有 `succeeded` 的 job 可匯出。

**檔名用 RFC 5987 的 `filename*=UTF-8''…`**，因為 `title` 幾乎一定是中文；只用 `filename=` 會在部分瀏覽器變成亂碼。

### 8.2 Markdown 格式

`````markdown
# 九月部門會議

- **來源檔案：** 2026-09-17 部門會議.mp4
- **時長：** 01:15:21
- **語言：** zh-TW
- **模型：** microsoft/mai-transcribe-2.5
- **建立時間：** 2026-09-17 15:04 (UTC+8)
- **匯出時間：** 2026-09-17 16:30 (UTC+8)

---

**[00:00:03] 王經理**

今天想跟大家聊一下第三季的進度與風險。

**[00:00:12] SPEAKER_01**

好的，我先報告目前的完成度。
`````

規則：

- 時間戳格式 `[HH:MM:SS]`，取 `start_ms` 無條件捨去到秒。超過一小時仍用同一格式（`[01:15:21]`），不切成 `[75:21]`。
- 語者顯示 `display_name ?? label`；沒有語者的句子省略語者部分，只留 `**[00:00:03]**`。
- **連續同一語者的句子合併成一段**，中間以空格相接，只在語者切換時另起新的標頭。否則一份一小時的逐字稿會產出一千多個標頭，在 Markdown 閱讀器裡完全無法讀。
- 中繼資料區的時間依環境變數 `EXPORT_TIMEZONE`（預設 `Asia/Taipei`）轉換並標註時區 — 這份檔案是給人讀的，不是給機器解析的，UTC 反而礙事。
- 檔案結尾保留一個換行。

---

## 9. （已移除）

管理者額度系統已整個移除，本節不再有端點；改為每人自帶 OpenRouter key，見 §15。章節編號保留，避免其他文件與程式註解的 § 引用失效。

---

## 10. 輪詢契約

前端不用 SSE 或 WebSocket，改用輪詢（`FEATURE.md` 的轉檔是分鐘級工作，秒級延遲無感）。

| 畫面 | 端點 | 間隔 | 停止條件 |
| --- | --- | --- | --- |
| 工作列表 | `GET /jobs/status?ids=…` | 3 秒 | 畫面上沒有未完成的 job |
| 結果頁（進行中） | `GET /jobs/{id}` | 2 秒 | `status` 進入終態 |
| 上傳中 | 不輪詢 | — | 進度來自前端自己的 `XMLHttpRequest.upload.onprogress` |

規則：

1. **只對未完成的 job 輪詢。** 列表頁把可見列中 `status ∈ {awaiting_upload, queued, processing}` 的 id 收集起來送一次批次查詢，沒有這類 job 就完全不發請求。
2. **分頁籤隱藏時暫停。** 監聽 `document.visibilitychange`，隱藏即停、恢復即立刻查一次再回到常規間隔。
3. **退避。** 連續失敗時間隔加倍，上限 30 秒；成功一次即歸位。
4. **`updated_at` 沒變就不重繪。** `GET /jobs/status` 回的 `updated_at` 是比對依據，避免每 3 秒重繪整個列表。
5. 結果頁在 `status` 轉為 `succeeded` 的那一刻，停止輪詢並改為請求 `GET /jobs/{id}/transcript`。

---

## 11. 速率限制

| 端點 | 限制 | 依據 |
| --- | --- | --- |
| `POST /auth/login` | 10 次 / 15 分鐘 | `username` 與來源 IP 分別計算 |
| `POST /auth/refresh` | 60 次 / 小時 | 使用者 |
| `PUT /jobs/{id}/chunks/{index}` | 不限 | 已由 `MAX_UPLOAD_BYTES` 與磁碟空間檢查約束 |
| `GET /jobs/status` | 60 次 / 分鐘 | 使用者（3 秒輪詢的兩倍餘裕） |
| 其他 | 300 次 / 分鐘 | 使用者 |

超限回 `429` 並帶 `Retry-After` 標頭。

---

## 12. 環境變數

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `DATABASE_URL` | — | `postgresql+psycopg://user:pass@host:5432/keyasr` |
| `JWT_SECRET` | — | HS256 簽章金鑰，最少 32 bytes。**每個環境不同**。 |
| `JWT_ACCESS_TTL_SECONDS` | `900` | Access token 存活 |
| `JWT_REFRESH_TTL_SECONDS` | `1209600` | Refresh token 存活（14 天） |
| `OPENROUTER_KEY_SECRET` | — | **必填。** 加密使用者 OpenRouter key 的 Fernet 金鑰（產生：`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`）。缺少或格式錯誤時服務啟動即失敗。**請備份；遺失或更換會讓所有人已存的 key 失效**，使用者須重新輸入。 |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | |
| `TRANSCRIBE_MODEL` | `microsoft/mai-transcribe-2.5` | OpenRouter 的模型 id（含供應商前綴） |
| `OPENROUTER_TIMEOUT_SECONDS` | `600` | 單一轉寫請求的逾時 |
| `KEY_STATUS_CACHE_SECONDS` | `60` | 使用者 key 餘額 / 用量（§15）的行程內快取秒數 |
| `PRICE_PER_AUDIO_MINUTE_USD` | `0.0016667` | **後備單價**（= 0.10 USD / 小時）：取不到 OpenRouter 單價時才用（§16、`DB.md` §5） |
| `PRICING_CACHE_SECONDS` | `3600` | OpenRouter 單價的行程內快取秒數 |
| `MODELS_DIR` | `./models` | VAD / 聲紋模型目錄 |
| `ESTIMATE_BITRATE_KBPS` | `128` | `POST /jobs` 粗估用的假設位元率 |
| `MEDIA_ROOT` | `/var/lib/keyasr/media` | 暫存媒體根目錄。`storage_path` 相對於此。 |
| `FRONTEND_DIST_DIR` | `./frontend/dist` | 打包後的前端目錄，由後端直接提供；目錄不存在就不掛（純後端開發） |
| `MAX_UPLOAD_BYTES` | `5368709120` | 單檔上限（5 GB） |
| `UPLOAD_CHUNK_SIZE` | `8388608` | 分塊大小（8 MB） |
| `UPLOAD_EXPIRY_HOURS` | `24` | 上傳工作階段存活 |
| `RETRY_WINDOW_HOURS` | `24` | 失敗後媒體保留多久以供重試 |
| `ALLOWED_MIME_TYPES` | 見下 | 逗號分隔 |
| `WORKER_ENABLED` | `true` | 是否啟動同進程 worker（測試設 `false`） |
| `WORKER_CONCURRENCY` | `1` | 同時處理的 job 數 |
| `WORKER_POLL_SECONDS` | `1` | 佇列輪詢間隔 |
| `PIPELINE_IMPL` | `openrouter` | `openrouter`＝真的轉檔；`fake`＝固定示範稿（測試用） |
| `FAKE_PIPELINE_SECONDS` | `30` | 假 pipeline 的執行秒數 |
| `WORKER_HEARTBEAT_SECONDS` | `30` | 心跳間隔（`DB.md` §4.3） |
| `EXPORT_TIMEZONE` | `Asia/Taipei` | Markdown 匯出的中繼資料時區 |
| `INIT_ADMIN_USERNAME` | — | 初始管理者帳號（`DB.md` §7） |
| `INIT_ADMIN_PASSWORD` | — | 初始管理者密碼 |
| `CORS_ORIGINS` | — | 前後端分開部署時才需要 |

> `KEYASR_BIND_ADDR`、`KEYASR_BACKEND_PORT`、`KEYASR_DB_PORT` 與 `TRUSTED_PROXY_IPS` 不是後端設定（`Settings` 不讀），只給 `docker-compose.yml` 與 uvicorn 啟動參數用，說明見 `README.md`。

`ALLOWED_MIME_TYPES` 預設：

```
audio/mpeg, audio/mp4, audio/aac, audio/wav, audio/x-wav, audio/flac,
audio/ogg, audio/webm, video/mp4, video/quicktime, video/x-matroska, video/webm
```

> **`INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD` 取代目前 `backend/settings.py` 讀的 `USERNAME` / `PASSWORD`。**
> `USERNAME` 在 Windows 與部分 shell 是既有的系統環境變數，而 `load_dotenv()` 預設不覆寫既有環境變數 — 沿用原名會讓 `.env` 那一行在某些環境下被靜默忽略。詳見 `DB.md` §7。

---

## 13. 已知的未實作項目

| 項目 | 現況 | 加入時的作法 |
| --- | --- | --- |
| Segment 拆分／合併 | 未實作 | `POST /jobs/{id}/segments/{sid}/split`、`POST /jobs/{id}/segments/merge`；schema 已預留（`DB.md` §4.5 的 `DEFERRABLE`） |
| SRT / VTT 匯出 | 未實作 | `?format=srt`，純序列化層 |
| 逐字稿分享給其他使用者 | 不在範圍：目前只有擁有者看得到（§6.1） | 加一張 `job_acl` 表，並在 `get_job_or_404` 與 §6.1 的過濾條件納入被分享者 |
| SSE 進度推送 | 不採用（改用輪詢） | 若改用，`GET /jobs/{id}/events` 回 `text/event-stream`；§10 的輪詢作為降級路徑保留 |
| 逐字稿全文搜尋 | 未實作（只搜 `title`） | `GET /segments/search?q=`，`segments_text_trgm_idx` 已備妥 |

## 14. 個人詞彙表與詞彙群組

全部在 `/me/dictionary` 底下，只操作自己的資料；別人的 `id` 一律視為不存在（`404 term_not_found` / `404 group_not_found`）。詞數不設上限、不分頁。

詞彙以**群組**組織：一個詞可以屬於多個群組，也可以不屬於任何群組。建立 job 時（`POST /jobs`，§5.1）選一個或多個群組，取聯集後快照進 job 的 `phrases` 與 `dictionary_groups`，見 `DB.md` §4.7。詞的 `description` 只給自己看，**不會送給模型**。

長度限制：`term` 去頭尾空白後 1–200 字；`description` ≤ 500 字（空白字串視同沒有）；群組 `name` 1–100 字。

### 14.1 詞彙

| 方法 | 路徑 | 主體 | 回應 |
| --- | --- | --- | --- |
| `GET` | `/me/dictionary/terms` | — | `200 {"items": [Term]}`，全部詞 |
| `POST` | `/me/dictionary/terms` | `{"items": [{"term", "description"?}], "group_ids"?: []}` | `201 {"created": [Term], "existing": [Term]}` |
| `PATCH` | `/me/dictionary/terms/{id}` | `{"term"?, "description"?}` | `200 Term`；`description: null` 清空；改名撞到既有詞 → `409 term_taken` |
| `POST` | `/me/dictionary/terms/bulk-delete` | `{"ids": []}` | `204`；刪詞會一併從所有群組移除 |

`Term = {"id", "term", "description", "group_ids", "created_at", "updated_at"}`。

批次新增的規則：

- 同一批內重複（不分大小寫）的合併成一筆。
- **已存在的詞不會重建**（同一個詞只有一筆、一個 id），但仍會加入 `group_ids` 指定的群組；使用者在某群組貼上一份清單，就是要整份清單都在這個群組裡。
- 輸入的那一行帶了說明、而既有的詞沒有說明時，把說明寫入既有的詞；既有的詞已有說明則不覆寫。
- `created` 與 `existing` 都是完整的詞物件。`group_ids` 中有不屬於自己（或不存在）的群組 → `404 group_not_found`，整批不套用。

### 14.2 群組

| 方法 | 路徑 | 主體 | 回應 |
| --- | --- | --- | --- |
| `GET` | `/me/dictionary/groups` | — | `200 {"items": [Group]}`，依名稱排序 |
| `POST` | `/me/dictionary/groups` | `{"name"}` | `201 Group`；撞名（不分大小寫）→ `409 group_name_taken` |
| `PATCH` | `/me/dictionary/groups/{id}` | `{"name"}` | `200 Group` |
| `DELETE` | `/me/dictionary/groups/{id}` | — | `204`；**只刪群組與成員關係，不刪詞** |
| `POST` | `/me/dictionary/groups/{id}/terms` | `{"term_ids": []}` | `200 Group`；加入成員，冪等（已在群組裡的略過） |
| `POST` | `/me/dictionary/groups/{id}/terms/remove` | `{"term_ids": []}` | `200 Group`；移出成員，冪等 |

`Group = {"id", "name", "term_count", "created_at", "updated_at"}`。

批次操作中只要有一個 id 不屬於自己，整批回 `404 term_not_found` / `group_not_found`，不做部分套用。

---

## 15. OpenRouter key（`/me/openrouter-key`）

每位使用者（含初始管理者）各自設定自己的 key，費用由他自己的 OpenRouter 帳戶負擔；伺服器沒有共用 key。轉檔一律使用 **job 擁有者**的 key。沒設 key 就不能建立、完成或重試任何轉檔（`409 openrouter_key_missing`）。

key 以 Fernet 加密後存在資料庫（金鑰是 `OPENROUTER_KEY_SECRET`，見 §12）。**明文只存在於 `PUT` 請求本身與解密後送往 OpenRouter 的 `Authorization` header**，不進 log、例外訊息、audit log，也不會出現在任何回應。

| 方法 | 路徑 | 說明 |
| --- | --- | --- |
| `GET` | `/me/openrouter-key` | `200 {"configured", "hint", "updated_at"}`，不呼叫上游 |
| `PUT` | `/me/openrouter-key` | 主體 `{"key": "sk-or-…"}`。先用這把 key 呼叫上游 `GET /key` 驗證，通過才加密儲存，回 `200` 同上格式 |
| `DELETE` | `/me/openrouter-key` | 移除，`204` |
| `GET` | `/me/openrouter-key/status` | 後端解密後代打上游 `GET /key`，回餘額與用量 |

`PUT` 的錯誤：

| 狀態 | 條件 |
| --- | --- |
| `422 invalid_openrouter_key` | 上游回 `401`，OpenRouter 不接受這把 key（不儲存） |
| `502 upstream_unavailable` | 連不上 OpenRouter 或上游 `5xx`（不儲存） |
| `422 validation_error` | 格式不合（空字串、含空白或非 ASCII 可見字元、超過 256 字元） |

`GET /me/openrouter-key/status`：

```jsonc
// 200
{
  "label": "sk-or-v1-abc…def",
  "limit_usd": "20.000000",             // null = 這把 key 沒設上限
  "limit_remaining_usd": "12.400000",   // null = 無上限
  "limit_reset": "monthly",             // 或 null
  "usage_usd": "7.600000",
  "usage_daily_usd": "0.300000",
  "usage_weekly_usd": "1.200000",
  "usage_monthly_usd": "7.600000",
  "is_free_tier": false,
  "fetched_at": "2026-12-17T07:04:12.318Z"
}
```

| 狀態 | 條件 |
| --- | --- |
| `409 openrouter_key_missing` | 尚未設定 key |
| `409 openrouter_key_invalid` | 上游回 `401`（key 已被撤銷或失效） |
| `502 upstream_unavailable` | 上游暫時無法連線 |

這個結果在後端以使用者為單位快取 `KEY_STATUS_CACHE_SECONDS`（預設 60 秒），設定或移除 key 時清掉。服務**不查**帳戶總餘額（`GET /credits`），一般 key 常會被拒（403）。

若資料庫裡的密文解不開（多半是換了 `OPENROUTER_KEY_SECRET`），視同未設定並在後端記 error log；使用者重新輸入即可。

## 16. 預估單價（`GET /pricing`）

需登入。回傳目前模型每音訊分鐘的單價，供上傳頁與後端的成本預估使用：

```jsonc
// 200
{ "model": "microsoft/mai-transcribe-2.5", "usd_per_audio_minute": "0.001667", "source": "openrouter" }
```

| `source` | 意義 |
| --- | --- |
| `openrouter` | 取自 OpenRouter 公開的 `GET /models/{TRANSCRIBE_MODEL}/endpoints`（不帶 key）的 `pricing.prompt` |
| `fallback` | 取不到、或換算結果不在合理範圍，改用 `PRICE_PER_AUDIO_MINUTE_USD`（後端會記 warning） |

`pricing.prompt` 的單位解讀為 **USD / 音訊小時**（模型頁顯示 `$0.10/hour`，與 `"0.1"` 吻合），每分鐘單價為其 ÷ 60。換算出的每小時價格不在 `[0.01, 10]` USD 之間視為異常、改用後備值。結果快取 `PRICING_CACHE_SECONDS`（預設 3600 秒）。這只影響**預估**；實際成本以上游回應的 `usage.cost` 為準。
