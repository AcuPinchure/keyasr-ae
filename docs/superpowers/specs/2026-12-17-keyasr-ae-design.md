# KEYASR AcuPinchure Edition（keyasr-ae）設計文件

- 日期：2026-12-17
- 來源：fork 自 `/Users/admin/Documents/BigData/Repositories/keylm/keyasr-v2`（以下稱 v2）
- 狀態：設計已與需求方逐段確認；標「**建構者的決定**」的是我（撰寫者）補上、需求方未明講但已在對話中看過的提議

---

## 1. 目的與緣由

AE 是 v2 的分支版本，轉檔 pipeline 與登入系統與 v2 相同，差別在**誰付錢、誰看得到什麼、詞彙怎麼管**：

1. **每個人自帶 OpenRouter key 付費。** 服務端不再持有共用 key，也不再由管理者分配預算。每個人的花費與上限由他自己在 OpenRouter 上管理，AE 只負責顯示這把 key 的狀態，並在轉檔被 OpenRouter 擋下時講清楚原因。
2. **逐字稿只有擁有者看得到。** v2 是全員互看（v2 `FEATURE.md` 不在範圍第 2 點），AE 改為依使用者隔離，連管理者也不例外。
3. **詞彙表改成「群組」。** 一個詞可以屬於多個群組；轉檔時選一個或多個群組（或明確選「不使用詞彙表」），取聯集送給模型。取代 v2 的「每個詞一個啟用開關」。
4. **部署更精簡。** 不再有獨立的前端容器，前端靜態檔在建置後端映像時一起 build，由 FastAPI 直接提供。
5. **模型升級到 `microsoft/mai-transcribe-2.5`**，預估單價改向 OpenRouter 查詢。

AE 的全名 **AcuPinchure Edition** 要出現在頁面 header。

## 2. 目標、非目標、反目標

### 目標
- 每位使用者（含 root / 初始管理者）在 UI 設定自己的 OpenRouter key；沒設 key 就無法建立或重試任何轉檔。
- Header 顯示自己 key 的狀態：有上限顯示剩餘額度，無上限顯示「無上限」，未設定顯示警示。
- OpenRouter 擋下轉檔時（帳戶沒錢、key 上限用完、key 失效），失敗畫面顯示對應原因，儲值或換 key 後可直接重試。
- 詞彙表以群組管理，支援多選與拖放，詞彙池可依「全部 / 未分組 / 任選群組」篩選。
- 每個人只看得到、操作得到自己的 job、逐字稿與詞彙。
- 單一後端容器提供 API 與前端；Postgres 資料以 bind mount 放在 `./data/pg_data`。

### 非目標
- **不查 OpenRouter 帳戶總餘額**（`GET /api/v1/credits`）。一般 key 呼叫它常回 403，需求方明確不要。
- **不保留管理者額度系統**：`quota_limit_usd`、402 `quota_exceeded`、`/me/quota`、`/users/{id}/quota` 全部移除。v2 的成本計算只留作「轉檔前的預估金額」。
- 不改用 SQLite（曾討論，需求方決定維持 PostgreSQL 16）。
- 不在上線前重測 mai-transcribe-2.5 的請求上限（需求方決定先上線，有問題再說；見 §9.4）。
- 不提供跨使用者共享詞彙群組。
- 不提供 v2 → AE 的資料搬移工具（0004 起的 migration 讓 v2 資料庫可以直接升級，但不額外處理）。
- **不防部署者。** 管理者就是部署者：重設某人的密碼再以他登入，或直接查資料庫，都看得到他的逐字稿。隔離只針對一般使用者之間（需求方確認）。管理者重設密碼的功能照 v2 保留，不清除對方的 key。
- 不限制一次轉檔送出的詞數。transcribe-poc 曾量到 mai-transcribe-2 的 `phraseList` 上限為 50，但需求方之後實測已可超過 50；照 v2 不設上限。

### 反目標（技術上能跑但算失敗）
- **使用者的 OpenRouter key 外洩**：回傳給前端、寫進 log、出現在錯誤訊息或 audit log。前端永遠拿不到完整 key。
- **用 A 的 key 跑 B 的 job**。key 一律取自 job 擁有者。
- **預估金額擋住轉檔**。預估只是提示，OpenRouter 才是最終把關者。
- **任何人（含管理者）透過 id 猜到別人的 job 是否存在**。別人的 job 一律 404。

## 3. 限制與既有慣例（沿用 v2）

- 後端：FastAPI、SQLAlchemy 2.0（同步）、psycopg 3、Alembic（**手寫** migration）、pydantic-settings、`uv`、Python 3.12。
- 前端：React 18、Vite、TypeScript、Tailwind 3、手寫 shadcn 風格 Radix 元件、TanStack Query、react-i18next。設計規則照 v2 `docs/frontend/DESIGN-SYSTEM.md`（每個畫面恰好一顆 gradient primary、`h-8` 控制項、只用 token 顏色、首次載入用形狀相符的 skeleton、所有字串走 i18n 且 `zh-TW.json` / `en.json` 同時補齊）。
- 文件、程式註解、錯誤訊息以台灣繁體中文撰寫，與 v2 一致。
- 測試：後端 pytest（跑在真的 Postgres 上、走 migration）、前端 vitest。

## 4. 做法（Approaches）

| 選項 | 內容 | 取捨 | 結論 |
| --- | --- | --- | --- |
| **A. clone v2 原地改** | `git clone` v2 帶歷史，依序改資料庫 → 後端 → 前端 → 部署 | 保留已驗證的 pipeline 與測試；與 v2 的差異可用 git 比對 | **採用** |
| B. 新專案、把 v2 當參考重寫 | 從零建 repo | 丟掉 v2 的測試與 pipeline 驗證，工作量數倍 | 不採用 |
| C. 改用 SQLite | 降資源用量 | v2 大量用到 PG 專屬功能（`SKIP LOCKED`、`CITEXT`、陣列、`JSONB`、trigram、DEFERRABLE），改寫成本高 | 需求方決定不做 |

在做法 A 之下，需求方把「怎麼做」交給建構者，以下選擇已在對話中說明並獲同意：

| 決定 | 選擇 | 不選的理由 |
| --- | --- | --- |
| Schema 變更 | 在 v2 的 0001–0003 之後接著新增 migration（實作計畫依任務拆成 0004–0006，最終 schema 相同） | 壓成新的 0001 比較費工，且會讓 v2 資料庫無法直接升級 |
| 前端提供方式 | FastAPI 掛 `/assets` + SPA fallback | 容器內同時跑 nginx + uvicorn 要加行程管理器；v2 nginx 的「關掉請求緩衝」只是為了代理大檔上傳，直連 uvicorn 不需要 |
| 拖放函式庫 | `@dnd-kit/core`（+ `@dnd-kit/utilities` 視需要） | 原生 HTML5 拖放不能自訂「3 個詞」的拖曳影像、不支援鍵盤；`react-dnd` 底層同為 HTML5 拖放 |
| key 加密 | 後端用 `cryptography` 的 **Fernet**，金鑰在 `.env` | 用 pgcrypto 會讓明文 key 出現在 SQL 參數、可能進資料庫 log |
| 餘額查詢 | 後端代打 `GET /api/v1/key`，每人快取 60 秒 | 前端直打就得把 key 給前端（違反反目標） |

## 5. 資料庫（migration 0004–0006）

### 5.1 `users`
- **移除** `quota_limit_usd` 與約束 `users_quota_nonneg`。
- **新增**
  - `openrouter_key_ciphertext BYTEA NULL`：Fernet 密文。
  - `openrouter_key_hint TEXT NULL`：遮罩後的顯示字串（前 9 字元 + `…` + 末 4 字元，例如 `sk-or-v1-…3f9a`）。
  - `openrouter_key_updated_at TIMESTAMPTZ NULL`。
  - CHECK：三欄同為 NULL 或同為非 NULL。

### 5.2 `dictionary_terms`（沿用表名）
- **移除** `enabled`。
- **新增** `description TEXT NULL`，CHECK `description IS NULL OR char_length(description) <= 500`（**建構者的決定**：500 字上限）。
- 其餘不變：`term CITEXT`、`UNIQUE(owner_id, term)`、長度 1–200。

### 5.3 `dictionary_groups`（新表）
| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `id` | UUID PK `gen_random_uuid()` | |
| `owner_id` | UUID FK → `users.id` ON DELETE CASCADE | |
| `name` | CITEXT NOT NULL | 長度 1–100；`UNIQUE(owner_id, name)` |
| `created_at` / `updated_at` | TIMESTAMPTZ | |

### 5.4 `dictionary_group_terms`（新表，多對多）
| 欄位 | 型別 | 說明 |
| --- | --- | --- |
| `group_id` | UUID FK → `dictionary_groups.id` ON DELETE CASCADE | |
| `term_id` | UUID FK → `dictionary_terms.id` ON DELETE CASCADE | |
| `created_at` | TIMESTAMPTZ | |
| PK | `(group_id, term_id)` | 另建 `term_id` 索引供反查 |

群組與詞必須同一擁有者。**交給建構者**：在 service 層驗證即可；若想在 DB 層保證，可在中介表加 `owner_id` 並用複合外鍵 `(group_id, owner_id)` / `(term_id, owner_id)`。

刪除群組只刪中介列，不刪詞；刪除詞會一併從所有群組移除（CASCADE）。

### 5.5 `transcription_jobs`
- **新增** `dictionary_groups JSONB NOT NULL DEFAULT '[]'`：建立 job 當下所選群組的快照 `[{ "id": "…", "name": "…" }]`，供結果頁顯示。群組之後被改名或刪除都不影響。
- `phrases TEXT[]` 沿用：建立 job 當下所選群組的詞取**聯集**、不分大小寫去重，依詞的 `created_at, id` 排序。重試沿用同一份快照（v2 行為不變）。
- `model` 欄位的 server default 改為 `'microsoft/mai-transcribe-2.5'`（實際值仍由建立 job 時寫入 `settings.TRANSCRIBE_MODEL`）。
- 刪除索引 `jobs_quota_idx`（額度聚合已移除）。
- `jobs_owner_idx (owner_id, created_at DESC) WHERE deleted_at IS NULL` 保留，現在是列表頁的主要索引。

### 5.6 其他
- `admin_audit_log` 不動；舊的 `user.set_quota` 紀錄保留。key 的設定 / 移除**不**寫 audit log（audit 是記管理者動作，且不該留下任何 key 痕跡）。
- 每支新 migration 都要有可用的 downgrade（群組資料會遺失，可接受；`quota_limit_usd` 回復為 NULL、`enabled` 回復為 true）。

## 6. 後端

### 6.1 設定（`settings.py` / `.env.example`）
| 變數 | 變更 |
| --- | --- |
| `OPENROUTER_API_KEY` | **移除** |
| `DEFAULT_QUOTA_USD` | **移除** |
| `OPENROUTER_KEY_SECRET` | **新增，必填**。Fernet 金鑰（`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`）。缺少或格式錯誤時服務啟動即失敗 |
| `TRANSCRIBE_MODEL` | 預設改為 `microsoft/mai-transcribe-2.5` |
| `PRICE_PER_AUDIO_MINUTE_USD` | 語意改為「取不到 OpenRouter 單價時的後備值」，預設改為 `0.0016667`（= 0.10 USD / 小時） |
| `PRICING_CACHE_SECONDS` | **新增**，預設 `3600` |
| `KEY_STATUS_CACHE_SECONDS` | **新增**，預設 `60` |
| `FRONTEND_DIST_DIR` | **新增**，預設 `<repo>/frontend/dist`；目錄不存在時不掛前端（純後端開發） |
| `VITE_PRICE_PER_AUDIO_MINUTE_USD` | **移除**（前端改向後端取單價） |
| `KEYASR_FRONTEND_PORT` | **移除**；`KEYASR_BACKEND_PORT` 同時是 UI 的 port（host nginx 轉進來的目標） |
| `KEYASR_BIND_ADDR` | **新增**（compose 用，非後端設定），預設 `127.0.0.1`；見 §6.8 |
| `TRUSTED_PROXY_IPS` | **新增**（uvicorn 啟動參數用），compose 內 `*`、直接開發 `127.0.0.1`；見 §6.8 |

依賴新增 `cryptography`。

### 6.2 OpenRouter key（新 router：`/me/openrouter-key`）
| 端點 | 行為 |
| --- | --- |
| `GET /me/openrouter-key` | `{ configured, hint, updated_at }`，不呼叫上游 |
| `PUT /me/openrouter-key` `{ "key": "sk-or-…" }` | 先用這把 key 呼叫上游 `GET /api/v1/key` 驗證：401 → `422 invalid_openrouter_key`；連不上或 5xx → `502 upstream_unavailable`，**不儲存**。成功則加密存入、更新 hint、清掉該使用者的狀態快取，回 `{ configured: true, hint, updated_at }` |
| `DELETE /me/openrouter-key` | 清空三欄，204 |
| `GET /me/openrouter-key/status` | 後端解密後代打上游 `GET /api/v1/key`，回 `{ label, limit_usd, limit_remaining_usd, limit_reset, usage_usd, usage_daily_usd, usage_weekly_usd, usage_monthly_usd, is_free_tier, fetched_at }`。未設定 → `409 openrouter_key_missing`；上游 401 → `409 openrouter_key_invalid`；上游不可用 → `502 upstream_unavailable` |

- 金額欄位照 v2 慣例以字串回傳（`money()`）；`limit_usd` / `limit_remaining_usd` 為 `null` 代表無上限。
- 狀態快取：同進程記憶體 dict，key = user_id，存活 `KEY_STATUS_CACHE_SECONDS`；設定或移除 key 時清掉。（目前單一進程，無須共享快取。）
- `GET /auth/me` 的 `quota` 區塊**移除**，改為 `"openrouter_key": { "configured": bool, "hint": str|null }`，讓前端不必另打一次就能決定要不要擋上傳。
- 解密失敗（`InvalidToken`，多半是換了 `OPENROUTER_KEY_SECRET`）→ 視同未設定並記 error log。使用者重新輸入即可。
- key 的明文只存在於：PUT 請求本身、解密後送往 OpenRouter 的 `Authorization` header。不得進 log、例外訊息、回應。

### 6.3 預估單價（新端點 `GET /pricing`，需登入）
- 後端呼叫 `GET {OPENROUTER_BASE_URL}/models/{TRANSCRIBE_MODEL}/endpoints`（公開、不帶 key），取第一個 endpoint 的 `pricing.prompt`。
- **單位推論**：API 文件寫「USD per token」，但模型頁顯示 `Azure: $0.10/hour`，與 `"0.1"` 吻合，故**解讀為 USD / 音訊小時**；每分鐘單價 = 值 ÷ 60。
- 換算出的每小時價格不在 `[0.01, 10]` USD，或請求失敗 → 改用 `PRICE_PER_AUDIO_MINUTE_USD` 並記 warning。
- 快取 `PRICING_CACHE_SECONDS`。
- 回應：`{ "model": "microsoft/mai-transcribe-2.5", "usd_per_audio_minute": "0.001667", "source": "openrouter" | "fallback" }`。
- 所有用到單價的地方都改走這個 service：`services/upload.cost_for_duration`（POST /jobs 粗估、complete 精算、retry 重估）以及 `pipeline/openrouter.py` 在回應沒有 `usage.cost` 時的後備計算。
- 實際成本仍以上游回應的 `usage.cost` 加總為準（v2 行為不變）。

### 6.4 Job 與上傳
- **擁有者隔離**：`get_job_or_404(db, job_id)` 改為 `get_job_or_404(db, job_id, user)`，條件加上 `owner_id = user.id`；不符一律 `404 job_not_found`。所有 job / 上傳 / 逐字稿 / 語者 / 匯出端點都改用它。`GET /jobs/status` 只回自己的 id（別人的 id 靜默略過，與「查無」同處理）。`GET /jobs` 移除 `owner_id` 參數，固定只列自己的。管理者無例外；`is_owner_or_admin` / `require_owner_or_admin` 改為只看擁有者。
- **`POST /jobs`**
  - 新增**必填**欄位 `dictionary_group_ids: string[]`。空陣列 = 「不使用詞彙表」。欄位缺漏 → 422（這是「強制選擇」在 API 層的保證）。
  - 任一 id 不存在或不屬於自己 → `422 dictionary_group_not_found`（`details.ids` 列出問題 id）。
  - 未設定 key → `409 openrouter_key_missing`。
  - 移除 `402 quota_exceeded`。粗估照舊寫入 `estimated_cost_usd`，只是不再拿來擋。
  - 寫入 `phrases` 與 `dictionary_groups` 快照（§5.5）。
- **`POST /jobs/{id}/complete`**：移除額度檢查；仍用 ffprobe 時長精算 `estimated_cost_usd`。未設定 key → `409 openrouter_key_missing`（job 維持 `awaiting_upload`，設好 key 後可再按完成）。
- **`POST /jobs/{id}/retry`**：移除額度檢查；未設定 key → `409 openrouter_key_missing`。
- `services/quota.py`、`api/quota.py`、`schemas/quota.py` 中與額度上限相關的部分**刪除**；`MoneyIn` 若仍有使用者則搬到 `schemas/common.py`。
- Job 物件新增 `dictionary_groups`（快照）；`phrases`、`owner` 照舊。

### 6.5 Worker 與 pipeline
- `process_job` 讀 job 時一併取出**擁有者**的 key 並解密，作為參數傳給 `pipeline.run(..., api_key=...)`；`OpenRouterPipeline` 不再讀 `settings.OPENROUTER_API_KEY`。取不到 key → 失敗 `openrouter_key_missing`（在花錢之前）。
- 在 `mai/cloud.py` 將上游的不可重試狀態碼對應成明確的錯誤碼（`_should_retry` 已對 401/402/403 不重試，維持）：

| 上游狀態 | `error.code` | 使用者看到的意思 | 可重試 |
| --- | --- | --- | :---: |
| 401 | `openrouter_key_invalid` | key 無效或已被撤銷，請到設定頁更換 | ✓ |
| 402 | `insufficient_credits` | OpenRouter 帳戶餘額不足，儲值後按重試 | ✓ |
| 403 | `key_limit_exceeded` | 這把 key 的額度上限已用完，到 OpenRouter 調高上限後按重試 | ✓ |
| — | `openrouter_key_missing` | 尚未設定 OpenRouter key | ✓ |

  - `error_message` 保留上游回應的前 300 字（v2 `_describe()` 既有行為），讓 403 若其實是別的原因（例如審核、區域限制）時，使用者仍看得到真正的訊息。
  - 「可重試」沿用 v2 定義：`status = failed` 且媒體檔仍在（`RETRY_WINDOW_HOURS`，預設 24 小時）。
- **建構者的決定**：多片音訊在第 N 片被 402/403 擋下時，前 N−1 片已經付費。`PipelineError` 增加選填的 `cost_usd`，失敗時把已花的錢寫進 `actual_cost_usd`，讓列表看得到真實花費。（額度系統已移除，這個欄位只是資訊。）
- 模型登記：`mai/cloud.py` 新增 `MAI_TRANSCRIBE_2_5`，數值**沿用** `MAI_TRANSCRIBE_2`（15 MiB 牆、48 kbps、`verified_seconds=2621`），註解寫明「沿用 mai-transcribe-2 實測值，未對 2.5 重測；2026-12-17 決定先上線，有問題再說」。`OpenRouterPipeline.model` 依 `settings.TRANSCRIBE_MODEL` 選登記項，未登記的 id 退回 2.5 的數值。diarization、`phraseList`、`enhancedMode.transcribeStyle` 的請求格式不變。

### 6.6 詞彙表 API（取代 v2 API.md §14）
全部在 `/me/dictionary` 底下，只操作自己的資料；別人的 id 一律視為不存在。

| 端點 | 行為 |
| --- | --- |
| `GET /me/dictionary/terms` | 全部詞（不分頁），每筆含 `id, term, description, group_ids, created_at, updated_at` |
| `POST /me/dictionary/terms` `{ items: [{ term, description? }], group_ids?: [] }` | 批次新增。同批重複（不分大小寫）的合併成一筆。**已存在的詞不重建（同一個詞只有一筆、一個 ID），但同樣加入 `group_ids`**（使用者在某群組貼上一份清單，就是要整份清單都在這個群組裡）。輸入的那一行若帶了說明，而既有的詞沒有說明，就把這段說明寫入既有的詞；既有的詞已有說明則不覆寫（需求方確認）。回 `{ created: [...], existing: [...] }`，兩者皆為完整的詞物件 |
| `PATCH /me/dictionary/terms/{id}` `{ term?, description? }` | 改詞或說明；`description: null` 清空；改名撞到既有詞 → `409 term_taken` |
| `POST /me/dictionary/terms/bulk-delete` `{ ids: [] }` | 批次刪除 |
| `GET /me/dictionary/groups` | 全部群組，每筆含 `id, name, term_count, created_at, updated_at`，依名稱排序 |
| `POST /me/dictionary/groups` `{ name }` | 撞名 → `409 group_name_taken` |
| `PATCH /me/dictionary/groups/{id}` `{ name }` | 改名 |
| `DELETE /me/dictionary/groups/{id}` | 刪群組，不刪詞 |
| `POST /me/dictionary/groups/{id}/terms` `{ term_ids: [] }` | 加入成員（冪等，已在群組裡的略過） |
| `POST /me/dictionary/groups/{id}/terms/remove` `{ term_ids: [] }` | 移出成員（冪等） |

- 批次操作中只要有一個 id 不屬於自己 → 整批 `404 term_not_found` / `group_not_found`，不做部分套用。
- 端點形狀（例如用 `bulk-delete` 還是 DELETE 帶 body）**交給建構者**，原則是與 v2 既有風格一致、測試好寫。

### 6.7 使用者管理（管理者）
- `GET /users` / `GET /users/{id}`：移除 `quota_limit_usd`、`spent_usd`、`pending_usd`（與其 LATERAL 聚合）；新增 `openrouter_key_configured: bool`。`job_count` 要不要保留**交給建構者**。
- `POST /users` / `PATCH /users/{id}`：移除 `quota_limit_usd`。
- 管理者看不到、也不能設定別人的 key。

### 6.8 來源 IP
部署機上由 **host 的 nginx 終結 HTTPS** 後轉給後端容器（需求方確認）。v2 的 `api/deps.py:client_ip` 無條件採信 `X-Forwarded-For`，若容器 port 對外開放，任何人都能偽造 IP 繞過登入的每 IP 鎖定。改為（**建構者的決定**）：
- compose 把後端 port 只發布在本機：`"${KEYASR_BIND_ADDR:-127.0.0.1}:${KEYASR_BACKEND_PORT:-8000}:8000"`，只有 host 上的 nginx 連得到。
- uvicorn 以 `--proxy-headers --forwarded-allow-ips "$TRUSTED_PROXY_IPS"` 啟動。容器內看到的來源是 Docker bridge 的 gateway（位址不固定），所以 compose 裡 `TRUSTED_PROXY_IPS` 設為 `*`——安全前提是上一點的本機綁定。直接跑 uvicorn 開發時預設 `127.0.0.1`。
- `client_ip` 只用 `request.client.host`（uvicorn 已依受信任代理改寫過），不再自行解析 `X-Forwarded-For`。
- README 附 host nginx 的範例設定。**必須**包含 `client_max_body_size 0;`（或至少大於 `UPLOAD_CHUNK_SIZE` 的 8 MB；nginx 預設 1 MB 會讓分塊上傳全部失敗）、`proxy_request_buffering off;`、`X-Forwarded-For` / `X-Forwarded-Proto` header、`proxy_read_timeout 600s`，沿用 v2 `frontend/nginx.conf` 的 `/api/` 區塊。

### 6.9 其他相容性細節（建構者的決定）
- `job_status` enum 的 `rejected_quota` 值保留（移除 PG enum 值很麻煩），但不再產生；前端標籤照留。
- 續傳（上傳頁的 `?resume=`）不再詢問詞彙群組：群組快照在 `POST /jobs` 當下就已寫入。
- v2 遺留的 job（`dictionary_groups` 為空但 `phrases` 非空）在結果頁顯示「N 個詞（未記錄群組）」。

### 6.10 提供前端
- `FRONTEND_DIST_DIR` 存在時：
  - `/assets/*` → 靜態檔，`Cache-Control: public, max-age=31536000, immutable`。
  - 其他 `GET` 且非 `/api` 開頭的路徑：若對應到 dist 根目錄的實體檔（`logo.png`、`favicon.svg`…）就回該檔，否則回 `index.html`，`Cache-Control: no-cache`。
  - `/api/*` 未匹配的路徑維持 404 JSON，不能被 SPA fallback 吃掉。
- 開發時仍可用 `npm run dev`（vite proxy `/api` → 後端），行為不變。

## 7. 前端

### 7.1 Header 與品牌
```
[KEYASR logo] AcuPinchure Edition   轉檔工作  詞彙表  設定  使用者      ● key 剩 $12.40   中文▾  Richard▾
```
- 「AcuPinchure Edition」做進 `Logo` 元件（小字、`text-text-secondary`），header 與登入頁都會顯示。
- 瀏覽器分頁標題：`KEYASR · AcuPinchure Edition`。
- `QuotaIndicator` 改為 **key 狀態指示器**（資料來自 `GET /me/openrouter-key/status`，`staleTime` 60 秒）：

| 狀態 | 顯示 | 色調 |
| --- | --- | --- |
| 有上限 | `key 剩 $X.XX`；剩餘 < 上限 10% 轉警示 | ok / warning |
| 無上限 | `無上限` | ok |
| 未設定（`/auth/me` 已知） | `未設定 key` | warning |
| key 失效 | `key 失效` | error |
| 上游不可用 | `無法取得` | 中性 |

  Tooltip 顯示：已用（總計 / 今日 / 本月）、上限、重置週期。點擊 → `/settings?tab=openrouter`。
- 導覽列新增「詞彙表」（`/dictionary`），位於「轉檔工作」與「設定」之間。

### 7.2 設定頁 `/settings`
- 分頁：**個人資料**（移除額度區塊）、**密碼**、**OpenRouter key**（新）。
- `?tab=dictionary` 轉址到 `/dictionary`（v2 的舊連結不壞）。
- **OpenRouter key 分頁**
  - 已設定：遮罩 hint、OpenRouter 上的 label、上限 / 剩餘 / 重置週期、已用（總計 / 今日 / 本週 / 本月）、「更換」與「移除」（移除需 AlertDialog 確認）。
  - 未設定：說明文字（到 openrouter.ai/keys 建立 key；建議在 OpenRouter 為 key 設上限）＋ 密碼型輸入框 ＋「儲存」（此分頁的 primary）。
  - 驗證失敗顯示 `invalid_openrouter_key` / `upstream_unavailable` 的訊息，輸入框保留內容。

### 7.3 詞彙表頁 `/dictionary`（需求方選定的 C 方案：A 主頁 + B 成員編輯器）

**主頁（標籤式）**
- 左側欄：`全部詞彙 (n)`、`未分組 (n)`、群組清單（名稱 + 詞數）、`＋ 新群組`。群組列的 `⋯` 選單：**編輯成員**、改名、刪除（AlertDialog 確認，說明「詞不會被刪除」）。點群組 = 篩選右側。
- 右側詞彙表格：核取方塊、拖曳把手、詞彙、說明、群組 chips。
  - 工具列：搜尋（比對詞與說明）、群組篩選 chips（全部 / 未分組 / 任選多個群組，取聯集）。
  - 多選：核取方塊、Shift+點選連續範圍、表頭全選（只作用於目前篩選結果）。
  - 選取後出現批次列：`已選 N 個`、`加入群組 ▾`、`移出群組 ▾`、`刪除`、`取消選取`。
  - **拖放**：拖一個已選取的列 = 拖整批；拖到左側任一群組 → 加入該群組；拖曳影像顯示「N 個詞」；可放下的群組顯示虛線外框。
  - 詞與說明可就地編輯（沿用 v2 `TermRow` 的編輯 / 取消模式）。
- 「＋ 新增詞彙」（此頁的 primary）：對話框內 textarea，一行一個詞，`詞彙 | 說明` 可順便帶說明；可選要加入的群組，**預設為目前正在看的群組**（看「全部 / 未分組」時預設不選）。結果以 toast 報告「新增 N 個、M 個已存在（已加入所選群組；原本沒有說明的已補上）」。
- 說明欄旁註明「只給自己看，不會送給模型」。

**成員編輯器（穿梭式，全螢幕對話框）**
- 由群組的「編輯成員」開啟。左：詞彙池，篩選（全部 / 未分組 / 任選多個群組）+ 搜尋；已在本群組的詞淡化並標示 ✓。右：本群組成員。
- 兩側皆可多選；拖到另一側或按 `加入 →` / `← 移出` 搬移。
- **每次搬移立即呼叫 API 存檔**，不另設「儲存」；對話框的 primary 是「完成」（關閉）。

**其他**
- 首次載入用形狀相符的 skeleton。
- 樂觀更新 + 失敗時回滾並 toast（v2 用 `setQueryData` 的模式）。
- 大量詞彙的效能（虛擬捲動等）**交給建構者**；以數千詞仍順暢為準。

### 7.4 上傳頁 `/jobs/new`
- 未設定 key：頁首顯示警示（說明 + 前往設定的連結），「開始轉檔」停用。
- 「詞彙預覽」換成 **詞彙群組** 多選欄位，與語言、風格並列、套用整批：選項為各群組（附詞數）與互斥的「不使用詞彙表」。**沒有預設值**；未選時「開始轉檔」停用並提示。
- 選定後顯示「將送出 N 個詞」（前端依詞的 `group_ids` 取聯集去重計算）。
- 預估金額改用 `GET /pricing` 的單價；key 有上限且預估總額 > `limit_remaining` 時顯示警示文字，**不擋**。
- 移除 v2 的 402 額度錯誤處理。

### 7.5 轉檔工作列表、結果頁、使用者管理
- 列表：移除擁有者篩選與擁有者欄。
- 結果頁側欄：顯示這次使用的詞彙群組（快照名稱）與詞數；「不使用詞彙表」也明示。
- 失敗畫面：§6.5 的新錯誤碼各有文案與行動按鈕（`openrouter_key_missing` / `openrouter_key_invalid` → 前往設定；`insufficient_credits` / `key_limit_exceeded` → 重試按鈕 + OpenRouter 連結）。
- 使用者管理：移除額度欄與編輯對話框的額度欄位；新增「OpenRouter key：已設定 / 未設定」欄。

### 7.6 i18n
所有新字串同時補齊 `zh-TW.json` 與 `en.json`；移除不再使用的 quota / dictionary-enabled 字串。

## 8. 部署

### 8.1 `backend/Dockerfile`（build context = repo root）
1. `node:22-alpine` 階段：`npm ci` → `npm run build`，產出 `frontend/dist`。
2. Python 階段：沿用 v2（ffmpeg、uv、模型檔烘進 `/app/models`），再 `COPY --from=<node 階段> /app/frontend/dist /app/frontend/dist`。
- 刪除 `frontend/Dockerfile`、`frontend/nginx.conf`、`frontend/.dockerignore`（或改成 repo 根目錄的 `.dockerignore` 排除 `node_modules`、`data/`、`.venv`）。

### 8.2 `docker-compose.yml`
- 容器名稱維持 v2 的 `keyasr-db`、`keyasr-backend`（部署機上不會有 v2，需求方確認）。
- `db`：`postgres:16-alpine`，`volumes: ./data/pg_data:/var/lib/postgresql/data`（bind mount，取代 named volume）。
- `backend`：`volumes: ./data/media:/var/lib/keyasr/media`（媒體也放 `./data`，已獲同意）；`ports` 只綁本機（§6.8）；啟動時先 `alembic upgrade head` 再 uvicorn（沿用），uvicorn 加上 proxy headers 參數（§6.8）。
- `db` 的 port 同樣只綁本機（`127.0.0.1:${KEYASR_DB_PORT:-5432}:5432`），資料庫不該對外（**建構者的決定**）。
- **移除** `frontend` 服務與 named volumes。
- `.gitignore` 已排除 `data/`。

### 8.3 Repo 初始化
- 在 `/Users/admin/Documents/python_projects/keyasr-ae` 取得 v2 的完整歷史（例如 `git init` + 以 v2 路徑為 remote fetch 後 checkout，或 clone 到暫存處再搬 `.git`），移除指向 v2 的 remote。本設計文件此時已在 `docs/superpowers/specs/`，checkout 後一併提交。
- 不帶入 `.env`、`.venv`、`models/`、`frontend/dist`、`node_modules`、`.pytest_cache`（皆已在 v2 `.gitignore` 或未追蹤）。
- `pyproject.toml` 的 `name` 維持 `keyasr`（Python 套件名不變），`description` 與 `version` 更新為 AE。

## 9. 文件、測試與已知風險

### 9.1 文件
同步更新 `README.md`、`docs/FEATURE.md`、`docs/backend/API.md`（§2.4、§4、§5、§6、§9 移除、§12、§14 重寫、新增 key / pricing 章節）、`docs/backend/DB.md`（§4.1、§4.3、§4.7、§5 改寫為「僅預估」）、`docs/frontend/LAYOUT.md`（header、路由、上傳頁、設定頁、詞彙表頁、使用者管理），以及 `backend/keyasr/api/README.md` 中與額度相關的段落。

### 9.2 後端測試（至少）
- key：PUT 驗證成功 / 401 / 上游不可用；資料庫內是密文；GET 只回 hint；DELETE；狀態端點的快取與失效；`InvalidToken` 視同未設定。
- pricing：正常解析、單位超出範圍時退回、請求失敗時退回、快取。
- 隔離：B 對 A 的 job 的每個端點都是 404（含管理者）；`GET /jobs` 只列自己的；`/jobs/status` 略過別人的 id。
- `POST /jobs`：缺 `dictionary_group_ids` → 422；別人的群組 → 422；未設 key → 409；快照為聯集去重。
- 詞彙表：群組 CRUD、成員增刪冪等、跨使用者 404、刪群組不刪詞、刪詞連帶移出群組。
- worker：上游 401 / 402 / 403 對應正確錯誤碼且可重試；未設 key 時在呼叫上游前失敗；使用的是擁有者的 key；部分付費時寫入 `actual_cost_usd`。
- migration：0004–0006 upgrade / downgrade 往返（沿用 v2 `test_migration.py` 模式）。
- 靜態檔：`/` 與深層路徑回 `index.html`，`/api/不存在` 回 404 JSON。
- 來源 IP：直接連線時偽造的 `X-Forwarded-For` 不會改變登入鎖定所用的 IP。

### 9.3 前端測試（至少）
詞彙表頁的多選（含 Shift 範圍）、批次加入 / 移出、篩選；上傳頁未設 key 與未選群組時停用；key 分頁的設定 / 移除；header 指示器各狀態。拖放本身以手動驗證為主。

### 9.4 已知風險
- **mai-transcribe-2.5 的請求上限未重測**：若 2.5 的牆比 2 小，長片段會被拒（現有程式會以 `LargeAudioRejected` 回報為上游錯誤）。需求方決定先上線。
- **OpenRouter `pricing.prompt` 的單位是推論的**：OpenRouter 若改變表示方式，§6.3 的範圍檢查會退回 `.env` 後備值並留 log，預估可能偏差，但不影響實際扣款。
- **403 的語意不唯一**：已以保留上游訊息緩解（§6.5）。
- **`OPENROUTER_KEY_SECRET` 遺失或更換** → 所有人的 key 失效，需重新輸入；README 要寫明備份這個值。

## 10. 留給建構者決定的事項（彙整）
- 群組 / 詞同擁有者的保證放在 service 層或 DB 複合外鍵（§5.4）。
- 詞彙表 API 的確切路徑形狀（§6.6），維持 v2 風格即可。
- `GET /users` 是否保留 `job_count`（§6.7）。
- 詞彙表大量資料的渲染策略（§7.3）。
- 實作順序與任務切分。
