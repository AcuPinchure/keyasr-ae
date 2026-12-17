# KEYASR — 資料庫設計

**版本：** 2026-12-17（AcuPinchure Edition）・ **資料庫：** PostgreSQL 16 ・ **ORM：** SQLAlchemy 2.0 ・ **Migration：** Alembic

本文件是 `docs/FEATURE.md` 的資料層實作規格。API 合約見 `docs/backend/API.md`，前端版面見 `docs/frontend/LAYOUT.md`。三份文件共用第 3 節的狀態機，改動狀態機必須三份同步。

> **Migration 0004–0006（AE 對 v2 的 schema 變更）：** `0004_drop_quota` 移除 `users` 的額度上限欄位與其 CHECK、移除 `jobs_quota_idx`，並把 `transcription_jobs.model` 的預設值改為 `microsoft/mai-transcribe-2.5`；`0005_user_openrouter_key` 為 `users` 新增三個 key 欄位（§4.1）；`0006_dictionary_groups` 移除詞的啟用開關欄位、新增 `description`、新增 `dictionary_groups` / `dictionary_group_terms` 兩張表，並為 job 新增 `dictionary_groups` 快照（§4.3、§4.7）。三支都有可用的 downgrade（群組資料會遺失，額度上限欄位回復為 `NULL`、啟用開關回復為啟用）。v2 的資料庫接著 0003 升上來即可。

---

## 1. 設計原則

1. **`transcription_jobs` 是唯一主軸。** 從「建立上傳」到「永久保存的逐字稿」都是同一列，不另外開 `transcripts` 表。它同時承載媒體中繼資料、流程狀態與成本紀錄。
2. **暫存與永久分欄不分表。** 原始媒體只活到 job 結束（`FEATURE.md`：*the original media files only survives during the process*），清理動作就是把 `storage_path` 設為 `NULL` 並記下 `media_deleted_at`；逐字稿、成本、中繼資料完全不受影響。
3. **語者是實體，不是字串。** `transcript_segments.speaker_id` 指向 `transcript_speakers`，所以「把 `SPEAKER_00` 改名成王經理」是一次 `UPDATE`，而不是掃過幾千列 segment。
4. **Job 一律軟刪除。** 逐字稿與成本紀錄是永久資料；`deleted_at` 讓列表看不到，但資料仍留著（沒有額度系統，軟刪除只是保留紀錄）。
4a. **Job 與詞彙只屬於擁有者。** 每個 job、逐字稿、詞彙與群組都以 `owner_id` 隔離，沒有跨使用者的讀取路徑，管理者也一樣（`API.md` §6.1）。
5. **金額一律 `NUMERIC`，不用浮點數。** `NUMERIC(12, 6)` — 六位小數足以容納 OpenRouter 的單次計費精度。
6. **時間有兩種，不要混。** 牆上時間一律 `TIMESTAMPTZ`（存 UTC）；音訊時間軸一律毫秒 `INTEGER`（`start_ms` / `end_ms` / `duration_ms`）。

---

## 2. 實體關係

```
                    ┌──────────────────┐
                    │      users       │
                    └────────┬─────────┘
             ┌───────────────┼───────────────┬──────────────────┐
             │               │               │                  │
             ▼               ▼               ▼                  ▼
    ┌────────────────┐  ┌──────────────────────┐   ┌──────────────────┐
    │ refresh_tokens │  │  transcription_jobs  │   │ admin_audit_log  │
    └────────────────┘  └──────────┬───────────┘   └──────────────────┘
                                   │
                    ┌──────────────┴──────────────┐
                    ▼                             ▼
         ┌──────────────────────┐      ┌───────────────────────┐
         │ transcript_speakers  │◀─────│  transcript_segments  │
         └──────────────────────┘      └───────────────────────┘

    users ──▶ dictionary_terms ◀──▶ dictionary_groups   （多對多：dictionary_group_terms）
```

| 表 | 用途 | 生命週期 |
| --- | --- | --- |
| `users` | 帳號、角色、加密後的 OpenRouter key | 永久（停用而非刪除） |
| `refresh_tokens` | JWT refresh 輪替與撤銷 | 過期後可清 |
| `transcription_jobs` | 轉檔工作 + 逐字稿的容器 | 永久（軟刪除） |
| `transcript_speakers` | 每個 job 的語者清單 | 隨 job 級聯 |
| `transcript_segments` | 逐字稿內容，一列一句 | 隨 job 級聯 |
| `admin_audit_log` | 管理動作軌跡（**可選**，見 §9） | 永久 |
| `dictionary_terms` | 每人的詞彙（keyword biasing） | 隨使用者級聯 |
| `dictionary_groups` | 每人的詞彙群組 | 隨使用者級聯 |
| `dictionary_group_terms` | 群組與詞的多對多關係 | 隨群組或詞級聯 |

---

## 3. Job 狀態機

**三份文件的共同契約。**

```
            POST /jobs
                 │
                 ▼
        ┌─────────────────┐
        │ awaiting_upload │──── 使用者取消 / 上傳逾期 ────▶ canceled
        └────────┬────────┘
                 │ POST /jobs/{id}/complete
                 │
                 ▼   （需已設定 OpenRouter key，否則 409，維持 awaiting_upload）
            ┌────────┐
            │ queued │
            └───┬────┘
                │ worker 取件
                ├──── 使用者取消 ────▶ canceled
                ▼
      ┌────────────┐
      │ processing │──── 使用者取消 ────▶ canceled
      └──┬──────┬──┘
   成功  │      │  失敗
         ▼      ▼
  ┌───────────┐ ┌────────┐
  │ succeeded │ │ failed │──── POST /jobs/{id}/retry ──▶ queued
  └───────────┘ └────────┘
```

| status | 中文 | 終態 | 媒體檔應存在 |
| --- | --- | :---: | :---: |
| `awaiting_upload` | 上傳中 | ✗ | 部分（累積中） |
| `queued` | 排隊中 | ✗ | ✓ |
| `processing` | 轉檔中 | ✗ | ✓ |
| `succeeded` | 已完成 | ✓ | ✗ |
| `failed` | 失敗 | ✓ | ✓（保留供重試，逾期清） |
| `canceled` | 已取消 | ✓ | ✗ |
| `rejected_quota` | （v2 遺留：額度不足） | ✓ | ✗ |

`rejected_quota` 是 v2 額度系統留下的 enum 值。Postgres 不方便移除 enum 值，所以保留，但 AE **不再產生**這個狀態；前端的標籤照留，給 v2 升級上來的舊資料顯示用。

**不變式：**

- `status` 為終態 ⟺ `finished_at IS NOT NULL`（由 CHECK 約束保證）。
- `storage_path IS NULL` ⟺ 媒體已被清除；此時 `media_deleted_at IS NOT NULL`。
- `failed` 是唯一可回到 `queued` 的終態，且僅當 `storage_path IS NOT NULL`（媒體已清就無從重跑，API 回 `409`）。
- `succeeded` 的 job 必定有 `actual_cost_usd`、`duration_ms`、`segment_count`。
- `failed` 的 job **可能**也有 `actual_cost_usd`：多片音訊在中途被 OpenRouter 拒絕（餘額不足、key 上限用完）時，前面幾片已經付費，這筆已發生的花費會寫進去。

---

## 4. Schema

### 4.0 擴充套件

```sql
CREATE EXTENSION IF NOT EXISTS "pgcrypto";  -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS "citext";    -- 大小寫不敏感的帳號 / email
CREATE EXTENSION IF NOT EXISTS "pg_trgm";   -- 標題與逐字稿的子字串搜尋
```

`updated_at` 一律靠 trigger 維護，不靠應用層記得寫：

```sql
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
```

### 4.1 `users`

```sql
CREATE TYPE user_role AS ENUM ('admin', 'user');

CREATE TABLE users (
    id                   UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    username             CITEXT      NOT NULL,
    email                CITEXT,
    display_name         TEXT        NOT NULL,
    password_hash        TEXT        NOT NULL,
    role                 user_role   NOT NULL DEFAULT 'user',
    is_active            BOOLEAN     NOT NULL DEFAULT TRUE,
    openrouter_key_ciphertext  BYTEA,
    openrouter_key_hint        TEXT,
    openrouter_key_updated_at  TIMESTAMPTZ,
    must_change_password BOOLEAN     NOT NULL DEFAULT FALSE,
    last_login_at        TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT users_username_key  UNIQUE (username),
    CONSTRAINT users_email_key     UNIQUE (email),
    CONSTRAINT users_username_len  CHECK (char_length(username) BETWEEN 3 AND 64),
    CONSTRAINT users_openrouter_key_all_or_none CHECK (
        (openrouter_key_ciphertext IS NULL) = (openrouter_key_hint IS NULL)
        AND (openrouter_key_hint IS NULL) = (openrouter_key_updated_at IS NULL)
    )
);

CREATE INDEX users_created_idx ON users (created_at DESC);
CREATE INDEX users_name_trgm_idx ON users USING gin (display_name gin_trgm_ops);

CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

| 欄位 | 說明 |
| --- | --- |
| `username` | **登入識別碼**。`CITEXT` 所以 `Alice` 與 `alice` 視為同一人。 |
| `email` | 選填聯絡欄位，**不用於登入**。本服務不寄信，留著給日後的通知用。`UNIQUE` 允許多筆 `NULL`（Postgres 語意）。 |
| `password_hash` | Argon2id。禁止存明碼或 MD5/SHA。 |
| `openrouter_key_ciphertext` | 使用者自己的 OpenRouter key，以 Fernet（金鑰為環境變數 `OPENROUTER_KEY_SECRET`）加密後的密文。資料庫裡**沒有明文**。換掉 `OPENROUTER_KEY_SECRET` 會讓所有密文解不開，後端視同未設定，使用者須重新輸入。 |
| `openrouter_key_hint` | 遮罩後的顯示字串（前 9 字元 + `…` + 末 4 字元，例如 `sk-or-v1-…3f9a`）。唯一會回給前端的 key 資訊。 |
| `openrouter_key_updated_at` | 最近一次設定的時間。三個 key 欄位同為 `NULL`（未設定）或同為非 `NULL`，由 CHECK 保證；設定與移除 key **不**寫 audit log。 |
| `must_change_password` | Bootstrap admin 與管理者重設密碼後設為 `TRUE`，前端強制導向改密碼流程。 |
| `is_active` | 停用帳號。`DELETE /users/{id}` 實際上是把這欄設 `FALSE`，因為 `transcription_jobs.owner_id` 有 `ON DELETE RESTRICT`。 |

### 4.2 `refresh_tokens`

```sql
CREATE TABLE refresh_tokens (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id      UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash   BYTEA       NOT NULL,
    family_id    UUID        NOT NULL,
    issued_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at   TIMESTAMPTZ NOT NULL,
    revoked_at   TIMESTAMPTZ,
    replaced_by  UUID        REFERENCES refresh_tokens(id) ON DELETE SET NULL,
    user_agent   TEXT,
    client_ip    INET,

    CONSTRAINT refresh_tokens_hash_key UNIQUE (token_hash)
);

CREATE INDEX refresh_tokens_user_live_idx ON refresh_tokens (user_id)
    WHERE revoked_at IS NULL;
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);
```

**存 hash 不存原值。** `token_hash` 是 refresh token 原文的 SHA-256；資料庫外洩不等於所有連線被接管。

**輪替與重放偵測。** 每次 `POST /auth/refresh` 都發新的 token、把舊的標 `revoked_at` 並填 `replaced_by`。同一個 `family_id` 串起一條輪替鏈；若收到一個**已經被撤銷**的 token，代表有人重放竊得的憑證 — 此時把整個 `family_id` 全數撤銷並強制重新登入。

`access_token` 不入庫（無狀態 JWT，存活時間短）。停用帳號後 access token 最多還能活到它自己過期為止，這是選用 JWT 的已知代價；需要立即踢人時，一併撤銷 refresh family 並把有效期壓短（見 `API.md` §2）。

### 4.3 `transcription_jobs`

```sql
CREATE TYPE job_status AS ENUM (
    'awaiting_upload',
    'queued',
    'processing',
    'succeeded',
    'failed',
    'canceled',
    'rejected_quota'
);

CREATE TABLE transcription_jobs (
    id                       UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id                 UUID        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,

    -- ── 使用者可見 ────────────────────────────────────────────────
    title                    TEXT        NOT NULL,
    language_hint            TEXT,
    detected_language        TEXT,

    -- ── 媒體中繼資料（媒體檔刪除後仍保留） ────────────────────────
    original_filename        TEXT        NOT NULL,
    mime_type                TEXT        NOT NULL,
    size_bytes               BIGINT      NOT NULL,
    duration_ms              INTEGER,
    checksum_sha256          BYTEA,

    -- ── 暫存媒體（生命週期只到 job 結束） ─────────────────────────
    storage_path             TEXT,
    upload_chunk_size        INTEGER,
    upload_received_bytes    BIGINT      NOT NULL DEFAULT 0,
    upload_received_chunks   INTEGER[]   NOT NULL DEFAULT '{}',
    upload_expires_at        TIMESTAMPTZ,
    media_deleted_at         TIMESTAMPTZ,

    -- ── 流程狀態 ─────────────────────────────────────────────────
    status                   job_status  NOT NULL DEFAULT 'awaiting_upload',
    progress_pct             SMALLINT    NOT NULL DEFAULT 0,
    progress_stage           TEXT,
    attempt_count            SMALLINT    NOT NULL DEFAULT 0,
    error_code               TEXT,
    error_message            TEXT,
    worker_heartbeat_at      TIMESTAMPTZ,

    -- ── 詞彙與轉檔選項（建立當下的快照，之後不變，重試沿用） ──────
    phrases                  TEXT[]      NOT NULL DEFAULT '{}',
    dictionary_groups        JSONB       NOT NULL DEFAULT '[]'::jsonb,
    transcribe_style         TEXT        NOT NULL DEFAULT 'verbatim',

    -- ── 成本 ────────────────────────────────────────────────────
    model                    TEXT        NOT NULL DEFAULT 'microsoft/mai-transcribe-2.5',
    openrouter_generation_id TEXT,
    estimated_cost_usd       NUMERIC(12, 6),
    actual_cost_usd          NUMERIC(12, 6),

    -- ── 結果摘要（避免列表頁為了數數去 COUNT segments） ───────────
    speaker_count            SMALLINT,
    segment_count            INTEGER,

    -- ── 時間軸 ──────────────────────────────────────────────────
    queued_at                TIMESTAMPTZ,
    started_at               TIMESTAMPTZ,
    finished_at              TIMESTAMPTZ,
    created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at               TIMESTAMPTZ,

    CONSTRAINT jobs_size_pos        CHECK (size_bytes > 0),
    CONSTRAINT jobs_duration_pos    CHECK (duration_ms IS NULL OR duration_ms > 0),
    CONSTRAINT jobs_progress_range  CHECK (progress_pct BETWEEN 0 AND 100),
    CONSTRAINT jobs_received_range  CHECK (upload_received_bytes BETWEEN 0 AND size_bytes),
    CONSTRAINT jobs_cost_nonneg     CHECK (
        (estimated_cost_usd IS NULL OR estimated_cost_usd >= 0) AND
        (actual_cost_usd    IS NULL OR actual_cost_usd    >= 0)
    ),
    CONSTRAINT jobs_terminal_finished CHECK (
        (status IN ('succeeded', 'failed', 'canceled', 'rejected_quota'))
        = (finished_at IS NOT NULL)
    )
);
```

索引：

```sql
-- 列表頁（只列自己的 job，這是主要索引）
CREATE INDEX jobs_owner_idx ON transcription_jobs (owner_id, created_at DESC)
    WHERE deleted_at IS NULL;

-- Worker 取件
CREATE INDEX jobs_queue_idx ON transcription_jobs (queued_at)
    WHERE status = 'queued';

-- 前端輪詢：只問未完成的
CREATE INDEX jobs_active_idx ON transcription_jobs (status)
    WHERE status IN ('awaiting_upload', 'queued', 'processing');

-- 媒體清理排程
CREATE INDEX jobs_media_gc_idx ON transcription_jobs (finished_at)
    WHERE storage_path IS NOT NULL;

-- 標題搜尋（中文子字串，trigram 而非 tsvector，理由見 §4.5）
CREATE INDEX jobs_title_trgm_idx ON transcription_jobs USING gin (title gin_trgm_ops);

CREATE TRIGGER jobs_set_updated_at BEFORE UPDATE ON transcription_jobs
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

| 欄位 | 說明 |
| --- | --- |
| `title` | 預設取 `original_filename` 去副檔名，使用者可改。 |
| `language_hint` | BCP-47（`zh-TW` / `en` / `ja`）。`NULL` = 交給模型自動偵測。 |
| `upload_received_chunks` | 已收到的分塊索引陣列。斷點續傳時 `GET /jobs/{id}` 直接回這個陣列，前端只補沒收到的塊。分塊數以 8 MB 為單位，10 GB 檔案約 1280 個整數，`INTEGER[]` 完全放得下。 |
| `upload_expires_at` | 上傳工作階段的死線（預設建立後 24 小時）。逾期由清理排程轉 `canceled` 並刪暫存檔。 |
| `progress_stage` | 自由字串，由 pipeline 自行定義（例如 `uploading_to_openrouter` / `diarizing` / `writing_segments`）。前端當成不透明標籤顯示，**不做邏輯判斷**。 |
| `worker_heartbeat_at` | Worker 處理中每 30 秒更新一次。服務啟動時把 `processing` 且心跳過期的 job 判為 `failed`（`error_code = "worker_lost"`），這是同進程 worker 沒有外部佇列時的復原手段。 |
| `phrases` | `POST /jobs` 當下所選群組的詞取**聯集**、不分大小寫去重、依詞的 `created_at, id` 排序的快照。Worker 只讀這份；之後改詞彙表不影響已建立的 job，重試沿用同一份。**不限詞數。** |
| `dictionary_groups` | 建立當下所選群組的快照 `[{"id": "…", "name": "…"}]`，供結果頁顯示；群組之後改名或刪除都不影響。「不使用詞彙表」為空陣列。v2 遺留的 job 會是空陣列但 `phrases` 非空。 |
| `model` | 建立 job 時寫入 `settings.TRANSCRIBE_MODEL`（預設 `microsoft/mai-transcribe-2.5`）；server default 只是後備。 |
| `openrouter_generation_id` | OpenRouter 回傳的 generation id，用來事後查帳與對帳。 |
| `speaker_count` / `segment_count` | 寫入 segments 的同一個交易裡一併更新。列表頁靠這兩欄，不需要 `COUNT(*)`。 |

> v2 的 `jobs_list_idx`（所有人可見全部 job 用）仍留在資料庫裡，但列表已不再使用它。

> **`storage_path` 存相對路徑，不存絕對路徑。** 例如 `2026/09/17/<job_id>.mp4`，根目錄由環境變數 `MEDIA_ROOT` 決定。換掛載點時不必動資料庫。

### 4.4 `transcript_speakers`

```sql
CREATE TABLE transcript_speakers (
    id           UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    job_id       UUID        NOT NULL REFERENCES transcription_jobs(id) ON DELETE CASCADE,
    label        TEXT        NOT NULL,
    display_name TEXT,
    seq          SMALLINT    NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT speakers_job_label_key UNIQUE (job_id, label),
    CONSTRAINT speakers_job_seq_key   UNIQUE (job_id, seq),
    CONSTRAINT speakers_seq_nonneg    CHECK (seq >= 0)
);

CREATE INDEX speakers_job_idx ON transcript_speakers (job_id, seq);

CREATE TRIGGER speakers_set_updated_at BEFORE UPDATE ON transcript_speakers
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
```

| 欄位 | 說明 |
| --- | --- |
| `label` | Pipeline 給的原始標籤，例如 `SPEAKER_00`。**永不修改** — 重跑 pipeline 時靠它對回去。 |
| `display_name` | 使用者改的名字。`NULL` 代表沿用 `label`，所以 UI 顯示邏輯是 `display_name ?? label`，而不是「建立時就把 label 複製一份」。 |
| `seq` | 首次出現順序（0 起算）。決定 UI 的語者配色索引與側欄排序，讓同一份逐字稿在不同裝置上顏色一致。 |

### 4.5 `transcript_segments`

```sql
CREATE TABLE transcript_segments (
    id          BIGSERIAL   PRIMARY KEY,
    job_id      UUID        NOT NULL REFERENCES transcription_jobs(id) ON DELETE CASCADE,
    seq         INTEGER     NOT NULL,
    start_ms    INTEGER     NOT NULL,
    end_ms      INTEGER     NOT NULL,
    speaker_id  UUID        REFERENCES transcript_speakers(id) ON DELETE SET NULL,
    text        TEXT        NOT NULL,
    confidence  REAL,
    edited_at   TIMESTAMPTZ,
    edited_by   UUID        REFERENCES users(id) ON DELETE SET NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT segments_job_seq_key UNIQUE (job_id, seq) DEFERRABLE INITIALLY IMMEDIATE,
    CONSTRAINT segments_time_order  CHECK (start_ms >= 0 AND end_ms >= start_ms),
    CONSTRAINT segments_edit_pair   CHECK ((edited_at IS NULL) = (edited_by IS NULL))
);

-- (job_id, seq) 的唯一索引由上面的 UNIQUE 約束自動建立，不需重複建。
CREATE INDEX segments_job_start_idx ON transcript_segments (job_id, start_ms);
CREATE INDEX segments_speaker_idx   ON transcript_segments (speaker_id);
CREATE INDEX segments_text_trgm_idx ON transcript_segments USING gin (text gin_trgm_ops);
```

**為什麼 `UNIQUE (job_id, seq)` 要 `DEFERRABLE`：** 未來若實作句子的拆分／合併（§10），必須整批重新編號，中間必然出現短暫的序號衝突。`DEFERRABLE INITIALLY IMMEDIATE` 讓平常維持立即檢查，只在需要時於交易內 `SET CONSTRAINTS segments_job_seq_key DEFERRED`。現在加這一個關鍵字是零成本的，事後改要重建索引。

**為什麼全文檢索用 trigram 不用 `tsvector`：** Postgres 內建的 `to_tsvector` 沒有中文斷詞器，`'simple'` 設定會把整個中文句子當成一個 token，搜「經理」找不到「王經理說」。`pg_trgm` 走字元三連組，對中文子字串搜尋直接可用且不需安裝 `zhparser`。代價是索引較大、極短關鍵字（1 字）效果差 — 前端搜尋框因此限制最少 2 個字元。

**`edited_at` / `edited_by` 就是全部的編輯紀錄。** 不保留版本歷史、不留原始文字（`FEATURE.md` 沒有要求，且每句留一份原文等於逐字稿體積翻倍）。`edited_at IS NOT NULL` 即「這句被人改過」，前端可據此在該列加一個細微標記。

**`ON DELETE SET NULL` 於 `speaker_id`：** 語者被刪時（極少見，僅在重跑 pipeline 換了語者集合時發生），句子退化成「未指定語者」而不是連句子一起消失。

### 4.6 `admin_audit_log`（可選）

```sql
CREATE TABLE admin_audit_log (
    id          BIGSERIAL   PRIMARY KEY,
    actor_id    UUID        REFERENCES users(id) ON DELETE SET NULL,
    action      TEXT        NOT NULL,
    target_type TEXT        NOT NULL,
    target_id   UUID,
    detail      JSONB       NOT NULL DEFAULT '{}'::jsonb,
    client_ip   INET,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT audit_target_type_chk CHECK (target_type IN ('user', 'job'))
);

CREATE INDEX audit_target_idx ON admin_audit_log (target_type, target_id, created_at DESC);
CREATE INDEX audit_actor_idx  ON admin_audit_log (actor_id, created_at DESC);
```

記錄的 `action`：`user.create` / `user.update` / `user.set_role` / `user.set_quota`（v2 遺留，AE 不再產生，舊紀錄保留）/ `user.set_active` / `user.reset_password` / `job.delete`。`detail` 存變更前後值，例如 `{"from": 10.0, "to": 50.0}`。

**這張表可以砍。** 保留它的理由是角色與停用是動權限的操作，事後會有人問「誰把這個人升成管理者？」。若決定不做，直接移除本表與 `API.md` §4 那些端點裡對應的寫入即可 — 沒有任何其他設計依賴它。

**不記錄 OpenRouter key 的任何事件。** 這張表記的是管理者動作，而且不該留下任何 key 的痕跡。

### 4.7 詞彙表與群組

每位使用者自己的詞彙表（keyword biasing），以**群組**組織：一個詞可以屬於多個群組。詞數不設上限。

```sql
CREATE TABLE dictionary_terms (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    term        CITEXT      NOT NULL,
    description TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT dictionary_owner_term_key UNIQUE (owner_id, term),
    CONSTRAINT dictionary_term_len CHECK (char_length(term) BETWEEN 1 AND 200),
    CONSTRAINT dictionary_description_len
        CHECK (description IS NULL OR char_length(description) <= 500)
);
CREATE INDEX dictionary_owner_idx ON dictionary_terms (owner_id, created_at);

CREATE TABLE dictionary_groups (
    id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id    UUID        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name        CITEXT      NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT dictionary_groups_owner_name_key UNIQUE (owner_id, name),
    CONSTRAINT dictionary_groups_name_len CHECK (char_length(name) BETWEEN 1 AND 100)
);
CREATE INDEX dictionary_groups_owner_idx ON dictionary_groups (owner_id);

CREATE TABLE dictionary_group_terms (
    group_id    UUID        NOT NULL REFERENCES dictionary_groups(id) ON DELETE CASCADE,
    term_id     UUID        NOT NULL REFERENCES dictionary_terms(id) ON DELETE CASCADE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (group_id, term_id)
);
CREATE INDEX dictionary_group_terms_term_idx ON dictionary_group_terms (term_id);
```

（`dictionary_groups` 另有與其他表相同的 `updated_at` trigger。）

- `term` 用 `CITEXT`：`KEYPO` 與 `keypo` 視為同一個詞，同一個使用者只有一筆、一個 id。
- `description` 只給使用者自己看，**不會送給模型**。v2 的啟用開關欄位已移除，由「轉檔時選群組」取代。
- 群組與詞必須屬於同一位擁有者；這個保證放在 service 層（所有端點都以 `owner_id` 篩選，別人的 id 視為不存在），DB 層沒有複合外鍵。
- 刪除群組只刪 `dictionary_group_terms` 的列，不刪詞；刪除詞（或使用者）會一併從所有群組移除（CASCADE）。
- `transcription_jobs.phrases` / `dictionary_groups` 是 `POST /jobs` 當下的快照（§4.3）。Pipeline 把 `phrases` 以 `provider.options.azure.phraseList.phrases` 送出，每一片都帶同一份。
- 同理，`transcription_jobs.transcribe_style TEXT NOT NULL DEFAULT 'verbatim'`（`CHECK IN ('verbatim', 'clean')`，migration 0003）
  存建立當下的選擇；`clean` 時每一片送 `provider.options.azure.enhancedMode.modelOptions.transcribeStyle = "clean"`，`verbatim` 不送。

---

## 5. 成本估算（僅預估）

AE 沒有額度系統：不再有累計預算上限、不再有聚合查詢，也沒有任何檢查會因為金額而拒絕轉檔。每個人用自己的 OpenRouter key 付費，花費與上限由他在 OpenRouter 上管理（`API.md` §15）。資料庫裡的成本欄位只有兩個用途：轉檔前**提示**預估金額，與轉檔後**記錄**實際成本。

### 5.1 預估

上傳完成時 probe 出 `duration_ms`，再乘上單價：

```
estimated_cost_usd = ceil(duration_ms / 60000) * usd_per_audio_minute
```

單價 `usd_per_audio_minute` 由 `GET /pricing`（`API.md` §16）背後的 service 提供：平時取自 OpenRouter 公開的模型端點（快取 `PRICING_CACHE_SECONDS`），取不到或超出合理範圍 `[0.01, 10]` USD／音訊小時時退回環境變數 `PRICE_PER_AUDIO_MINUTE_USD`（預設 `0.0016667`）。`POST /jobs` 階段還沒有時長，改用 `size_bytes` 除以假設位元率（環境變數 `ESTIMATE_BITRATE_KBPS`，預設 128）粗估；`POST /jobs/{id}/complete` 以 probe 出的時長覆寫，`retry` 時重新估算。

預估金額寫在 `estimated_cost_usd`，**只是提示，不擋任何東西**。

### 5.2 實際成本回填

Job 成功後，在寫入 segments 的同一個交易裡：

```sql
UPDATE transcription_jobs
SET    status = 'succeeded',
       actual_cost_usd = :cost,
       openrouter_generation_id = :gen_id,
       finished_at = now(),
       progress_pct = 100,
       segment_count = :n_segments,
       speaker_count = :n_speakers
WHERE  id = :job_id;
```

`:cost` 是各片上游回應的 `usage.cost` 加總；回應沒有 `usage.cost` 時用實際送出的秒數乘上同一個單價。

**失敗的 job 也可能有 `actual_cost_usd`。** 多片音訊在第 N 片被 OpenRouter 以 `402` / `403` 拒絕時，前 N−1 片已經付費；`PipelineError` 帶著 `cost_usd`，失敗時寫進 `actual_cost_usd`，讓列表看得到真實花費。這個欄位現在只是資訊，不納入任何計算。

---

## 6. 媒體檔生命週期

| 時機 | 動作 |
| --- | --- |
| `POST /jobs` | 建立 `awaiting_upload` 列，配 `storage_path`，設 `upload_expires_at = now() + 24h` |
| 每個分塊寫入 | 追加到暫存檔，更新 `upload_received_bytes` 與 `upload_received_chunks` |
| `POST /jobs/{id}/complete` | 確認已設定 OpenRouter key、驗 `checksum_sha256`、probe `duration_ms`、精算預估、轉 `queued` |
| Job 轉 `succeeded` | **立即**刪除媒體檔，設 `storage_path = NULL`、`media_deleted_at = now()` |
| Job 轉 `failed` | **保留**媒體檔以便重試，直到 `finished_at + RETRY_WINDOW_HOURS`（預設 24）到期 |
| Job 轉 `canceled` | 立即刪除媒體檔 |
| 清理排程（每小時） | 掃 `jobs_media_gc_idx`：刪除逾期未取用的檔；把 `upload_expires_at` 過期的 `awaiting_upload` 轉 `canceled` |
| 服務啟動 | 把 `status = 'processing'` 且 `worker_heartbeat_at` 過期的 job 轉 `failed`，`error_code = "worker_lost"` |

清理排程還要處理**孤兒檔案** — 磁碟上有、資料庫查不到對應 `storage_path` 的檔案（多半來自寫入到一半就斷電）。以檔案 mtime 超過 48 小時為門檻刪除。

> `FEATURE.md`：*it is user's responsibility to keep the files*。前端上傳頁與結果頁都必須明白告知「原始檔不會保留」，見 `LAYOUT.md` §5.3。

---

## 7. 初始管理者（Bootstrap）

服務啟動、Alembic migration 跑完之後：

```
IF (SELECT count(*) FROM users) = 0 THEN
    建立 users 一列：
        username             = env INIT_ADMIN_USERNAME
        password_hash        = argon2(env INIT_ADMIN_PASSWORD)
        display_name         = env INIT_ADMIN_USERNAME
        role                 = 'admin'
        openrouter_key_*     = NULL          -- 尚未設定；初始管理者也要自己填
        must_change_password = TRUE
END IF
```

**只在 `users` 表為空時執行。** 條件不是「找不到這個 username」— 否則改了環境變數就會多長出一個管理者帳號，而且舊帳號還在。

**`must_change_password = TRUE`：** 初始密碼來自環境變數，也就是它同時存在於 `.env`、shell history 與可能的部署設定裡。前端在此旗標為真時，除了改密碼頁之外一律擋住（見 `LAYOUT.md` §4）。

> **`USERNAME` / `PASSWORD` 這兩個變數名要改掉。**
> 目前 `backend/settings.py` 讀的是 `USERNAME` 與 `PASSWORD`。`USERNAME` 在 Windows 與部分 shell 環境是**既有的系統環境變數**，而 `python-dotenv` 的 `load_dotenv()` **預設不覆寫既有環境變數** — 一旦執行環境本來就有 `USERNAME`，`.env` 那一行會被靜默忽略，服務會用作業系統的登入帳號名建立管理者，而且不報錯。
> 本文件一律使用 `INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD`。若必須沿用原名，請改成 `load_dotenv(override=True)` 並在部署文件標註此風險。

---

## 8. 常用查詢

### 8.1 列表頁（一頁 20 筆）

只列自己的 job（`owner_id` 固定是目前使用者，管理者也一樣；別人的 job 與不存在的 job 無法區分）：

```sql
SELECT j.id, j.title, j.status, j.progress_pct, j.duration_ms,
       j.speaker_count, j.segment_count, j.actual_cost_usd, j.created_at,
       j.owner_id
FROM   transcription_jobs j
WHERE  j.deleted_at IS NULL
  AND  j.owner_id = :user_id
  AND  (:status IS NULL   OR j.status = :status)
  AND  (:q IS NULL        OR j.title ILIKE '%' || :q || '%')
ORDER  BY j.created_at DESC
LIMIT  20 OFFSET :offset;
```

### 8.2 逐字稿全文（結果頁首次載入）

```sql
SELECT s.id, s.seq, s.start_ms, s.end_ms, s.text, s.confidence,
       s.edited_at, s.speaker_id,
       sp.label, sp.display_name, sp.seq AS speaker_seq
FROM   transcript_segments s
LEFT   JOIN transcript_speakers sp ON sp.id = s.speaker_id
WHERE  s.job_id = :job_id
ORDER  BY s.seq
LIMIT  :limit OFFSET :offset;
```

### 8.3 Worker 取件

即使目前是同進程單一 worker，也用 `SKIP LOCKED` 寫 — 這樣日後要拆成多個 worker 或多個後端副本時，這段查詢不必改：

```sql
UPDATE transcription_jobs
SET    status = 'processing',
       started_at = now(),
       attempt_count = attempt_count + 1,
       worker_heartbeat_at = now()
WHERE  id = (
    SELECT id FROM transcription_jobs
    WHERE  status = 'queued'
    ORDER  BY queued_at
    FOR UPDATE SKIP LOCKED
    LIMIT  1
)
RETURNING *;
```

### 8.4 使用者列表（管理者）

只列使用者與他們的 job 數，以及有沒有設定 key；看不到也不能設定別人的 key：

```sql
SELECT u.id, u.username, u.display_name, u.role, u.is_active,
       (u.openrouter_key_ciphertext IS NOT NULL) AS openrouter_key_configured,
       COALESCE(c.job_count, 0) AS job_count
FROM   users u
LEFT   JOIN LATERAL (
    SELECT COUNT(*) AS job_count
    FROM   transcription_jobs j
    WHERE  j.owner_id = u.id AND j.deleted_at IS NULL
) c ON TRUE
ORDER  BY u.created_at DESC;
```

（實際實作另會逐列確認密文能被目前的 `OPENROUTER_KEY_SECRET` 解開，解不開視同未設定。）

---

## 9. 容量估算

| 項目 | 估算 |
| --- | --- |
| 一小時錄音的 segment 數 | 約 900–1,200 列（平均每句 3–4 秒） |
| 單列 segment 大小 | 約 150 bytes（含索引約 300 bytes） |
| 一小時錄音的逐字稿 | 約 300 KB |
| 1,000 份一小時逐字稿 | 約 300 MB |
| 媒體暫存尖峰 | 併發上傳數 × 單檔上限（見 `API.md` §12 的 `MAX_UPLOAD_BYTES`） |

資料庫本身在可預見的規模內不會是瓶頸；真正需要盯的是媒體暫存目錄的可用空間，因為單一影片檔就可能是整個逐字稿資料庫的好幾倍大。監控 `MEDIA_ROOT` 所在磁碟的使用率，並在低於門檻時讓 `POST /jobs` 回 `503`。

---

## 10. 已知的未實作項目

以下都不在目前範圍，但 schema 已經預留，日後加入不需要破壞性 migration：

| 項目 | 現況 | 加入時的作法 |
| --- | --- | --- |
| Segment 拆分／合併 | 未實作 | `UNIQUE (job_id, seq)` 已設 `DEFERRABLE`，重新編號時 `SET CONSTRAINTS ... DEFERRED` 即可 |
| 逐字稿版本歷史 | 未實作，只有 `edited_at` / `edited_by` | 新增 `transcript_segment_revisions` 表，不動現有欄位 |
| 逐字稿分享給其他使用者 | 不在範圍：目前只有擁有者看得到 | `owner_id` 已在，加一張 `job_acl` 表並在 §8.1 加過濾條件 |
| 媒體預覽與時間戳跳轉 | 不在範圍（`FEATURE.md` 不在範圍第 1 點） | `start_ms` / `end_ms` 已足夠，屬純前端功能 |
| 匯出 SRT / VTT | v1 只做 Markdown | 純序列化層，不動 schema |

---

## 11. Migration 注意事項

1. **Enum 只能加值，不能改值。** `job_status` 若要新增狀態，用 `ALTER TYPE job_status ADD VALUE`（Postgres 12 起可在交易區塊內執行，但新值要等該交易提交後才能使用）。刪除或重新命名既有值需要重建型別並重寫整張表 — 所以 §3 的狀態機請在開工前定案。
2. **`CREATE INDEX CONCURRENTLY`。** `transcript_segments` 上線後會很大，補索引一律用 `CONCURRENTLY` 並在 Alembic 的該次 migration 設 `autocommit_block()`。
3. **擴充套件要先裝。** 第一次 migration 的最前面就要有 §4.0 的三個 `CREATE EXTENSION`，且執行的資料庫使用者需有建立擴充套件的權限。
4. **不要用 `alembic revision --autogenerate` 的產出直接上線。** 它偵測不到部分索引的 `WHERE` 子句、`DEFERRABLE` 約束與 trigger，這三樣在本 schema 裡都是刻意設計，每次都要人工比對。
