# KEYASR AcuPinchure Edition

影音轉逐字稿服務。上傳音訊或影片 → 跑轉檔 pipeline → 得到帶時間戳與語者標註的逐字稿，
可線上編輯與匯出 Markdown。逐字稿永久保存，**原始媒體檔只活到轉檔結束**（保留原檔是使用者的責任）。

AcuPinchure Edition（keyasr-ae）是 keyasr-v2 的分支，轉檔 pipeline 與登入系統與 v2 相同，差別在誰付錢、誰看得到什麼、詞彙怎麼管：

- 轉檔模型：`microsoft/mai-transcribe-2.5`（透過 OpenRouter）
- **每個人自帶 OpenRouter key 付費。** 伺服器沒有共用 key，也沒有管理者分配的額度；每位使用者（包含初始管理者）在「設定 → OpenRouter key」填自己的 key，header 會顯示這把 key 的剩餘額度。沒設 key 就不能轉檔。
- **逐字稿只有擁有者看得到**，管理者也一樣。
- **詞彙表以群組管理**：一個詞可以屬於多個群組，轉檔時選一個或多個群組（或明確選「不使用詞彙表」）。
- 角色：`admin`（可 CRUD 使用者）與 `user`
- 預估金額的單價取自 OpenRouter，只是提示，不會擋住轉檔
- 單一後端容器同時提供 API 與前端，資料放在 `./data`

## 快速上手（Docker 部署）

```bash
cp .env.example .env
# 1) 產生 JWT_SECRET，填進 .env
python -c "import secrets; print(secrets.token_urlsafe(48))"
# 2) 產生 OPENROUTER_KEY_SECRET，填進 .env（必填，缺少或格式錯誤時服務啟動即失敗）
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
# 3) 把 INIT_ADMIN_PASSWORD 改掉，然後
docker compose up -d --build
```

> **`OPENROUTER_KEY_SECRET` 請備份。** 使用者的 OpenRouter key 是用它加密後才存進資料庫的；
> 遺失或更換它會讓**所有人已存的 key 全部無法解密**，每個人都得回設定頁重新輸入。
> 它跟 `JWT_SECRET` 一樣每個環境各用一個，不要進版控。

- 服務跑在 `127.0.0.1:${KEYASR_BACKEND_PORT}`（預設 `8000`），**一個容器同時提供 UI 與 API**。
  對外請用 host 上的 nginx 終結 HTTPS（見下）。
- 資料在 `./data/pg_data`（Postgres）與 `./data/media`（暫存媒體），已被 `.gitignore` 排除；備份與搬移都是這個資料夾。
- 首次啟動時若 `users` 表為空，會自動建立初始管理者（`INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD`），
  首次登入必須改密碼。
- **沒有伺服器端的 OpenRouter key。** 初始管理者登入、改完密碼後，到「設定 → OpenRouter key」貼上自己的
  key（`sk-or-…`）才能轉檔；其他使用者也各自設定。建議在 OpenRouter 為每把 key 設上限。

### host nginx（HTTPS）

compose 只把 `db` 與 `backend` 發布在 `127.0.0.1`（`db` 固定綁 `127.0.0.1`；`KEYASR_BIND_ADDR` 只決定 `backend` 的發布位址，預設 `127.0.0.1`），外面連不到；
由 host 的 nginx 終結 HTTPS，再轉給 `127.0.0.1:${KEYASR_BACKEND_PORT}`。下面放在 HTTPS 的 `server` 區塊裡：

```nginx
server {
    listen 443 ssl;
    server_name asr.example.com;
    # ssl_certificate / ssl_certificate_key …

    # 分塊上傳（可能數 GB）必要：不限制請求主體大小、不要把請求先緩衝到磁碟。
    # nginx 預設 1 MB 會讓所有分塊（8 MB）上傳全部失敗。
    client_max_body_size 0;

    location / {
        proxy_pass http://127.0.0.1:8000;      # 與 KEYASR_BACKEND_PORT 一致
        proxy_request_buffering off;

        proxy_set_header Host $host;
        # 必須覆寫、不能用 $proxy_add_x_forwarded_for 追加：uvicorn 取 X-Forwarded-For 最左邊那一筆，
        # 追加會讓客戶端自己帶的偽造 IP 排在最前面。後端只監聽 127.0.0.1、前面只有這台 nginx，所以可信任它。
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;

        proxy_read_timeout 600s;
        proxy_send_timeout 600s;
    }
}
```

登入的「每 IP 鎖定」依賴來源 IP：後端以 `--proxy-headers --forwarded-allow-ips "$TRUSTED_PROXY_IPS"` 啟動
（compose 內 `TRUSTED_PROXY_IPS` 為 `*`），所以**安全前提是容器 port 只綁本機**。不要把 `KEYASR_BIND_ADDR`
改成 `0.0.0.0`，否則任何人都能偽造 `X-Forwarded-For` 繞過鎖定。

## 文件

| 文件 | 內容 |
| --- | --- |
| `docs/FEATURE.md` | 範圍 |
| `docs/backend/API.md` | HTTP 合約，基底路徑 `/api/v1` |
| `docs/backend/DB.md` | Schema（含 migration 0004–0006）、Job 狀態機、成本估算 |
| `docs/frontend/LAYOUT.md` | 頁面、路由、guard |
| `docs/frontend/DESIGN-SYSTEM.md` | 設計 token 與 class |
| `backend/keyasr/api/README.md` | 後端 router / 依賴的使用方式（新增端點前必讀） |
| `docs/superpowers/specs/2026-12-17-keyasr-ae-design.md` | AE 的設計文件（與 v2 的差異與取捨） |

## 技術堆疊

| 層 | 選型 |
| --- | --- |
| 後端 | FastAPI・SQLAlchemy 2.0（同步）・psycopg 3・Alembic・pydantic-settings |
| 資料庫 | PostgreSQL 16（`pgcrypto` / `citext` / `pg_trgm`） |
| 認證 | Argon2id・JWT HS256（access 15 分鐘 + refresh 14 天、輪替 + 重放偵測） |
| 使用者 key 加密 | `cryptography` 的 Fernet（金鑰 `OPENROUTER_KEY_SECRET`） |
| 套件管理 | `uv`（Python 3.12）；前端 `npm` |
| 前端 | React 18・Vite・TypeScript・Tailwind 3（建置後由後端提供） |

## 目錄

```
keyasr-ae/
├── pyproject.toml          # uv 專案（hatchling，packages = ["backend/keyasr"]）
├── .env / .env.example     # 後端與 docker compose 共用
├── docker-compose.yml      # db + backend（後端同時提供前端）
├── data/                   # pg_data/（Postgres）與 media/（暫存媒體）；不進版控
├── scripts/fetch_models.py # 下載 VAD / 聲紋模型到 models/（真 pipeline 用）
├── models/                 # 下載下來的 .onnx（不進版控）
├── backend/
│   ├── Dockerfile          # build context = repo root；先 build 前端，再把模型烘進 /app/models
│   ├── alembic.ini
│   ├── alembic/versions/   # 手寫 migration（不用 --autogenerate 的產出）
│   ├── keyasr/             # Python 套件（pipeline/openrouter.py + pipeline/mai/ 是真的轉檔）
│   └── tests/              # pytest
└── frontend/               # React SPA；建置到 frontend/dist，由後端在 / 提供
```

---

## 後端開發快速上手

### 1. 環境變數

```bash
cp .env.example .env          # 首次；已有 .env 就跳過
python -c "import secrets; print(secrets.token_urlsafe(48))"   # 產生 JWT_SECRET
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"   # 產生 OPENROUTER_KEY_SECRET（必填）
```

`OPENROUTER_KEY_SECRET` 沒填或格式錯誤時後端啟動即失敗。它要備份：換掉它，所有人已存的 OpenRouter key 都會失效。

### 2. 起資料庫

```bash
docker compose up -d db       # postgres:16-alpine，固定只發布在 127.0.0.1:5432（KEYASR_DB_PORT；不受 KEYASR_BIND_ADDR 影響）；資料在 ./data/pg_data
```

### 3. 安裝相依 + 建 schema

```bash
uv python install 3.12        # 需要時
uv sync
uv run alembic -c backend/alembic.ini upgrade head
```

### 4. 跑起來

```bash
uv run uvicorn keyasr.main:app --reload --port 8000 --proxy-headers --forwarded-allow-ips 127.0.0.1
# port 要與 KEYASR_BACKEND_PORT 一致；--proxy-headers 讓前面有反向代理時登入鎖定用的是真實來源 IP
```

純後端開發不必先 build 前端：`FRONTEND_DIST_DIR`（預設 `./frontend/dist`）目錄不存在時，後端就不掛前端。
前端開發請另外跑 `npm run dev`（見下方 Frontend，vite 會把 `/api` 代理到後端）。

- 健康檢查：<http://localhost:8000/api/v1/health>
- OpenAPI：<http://localhost:8000/api/v1/docs>
- 首次啟動時，若 `users` 表為空會自動建立初始管理者
  （帳密取自 `.env` 的 `INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD`；`.env.example` 的值只是占位，請先改掉。下面範例以 `admin` / `bigdata3.12` 代稱）。
  該帳號的 `must_change_password = true`，**首次登入必須改密碼**才能使用其他端點；
  改完密碼後也要到「設定 → OpenRouter key」填自己的 key 才能轉檔。

```bash
curl -s -X POST http://localhost:8000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"bigdata3.12"}'
```

### 5. 測試

```bash
uv run pytest backend/tests -q
```

測試會自動在同一台 Postgres 上建立 `keyasr_test` 資料庫、跑 migration、每個測試之間清表。
Worker 在測試中不會啟動（`WORKER_ENABLED=false`）。


### 6. 全部用 Docker 跑

```bash
docker compose up -d --build     # db + backend（127.0.0.1:8000，同時是 UI 與 API）
```

只有兩個服務：`db`（`keyasr-db`）與 `backend`（`keyasr-backend`）。前端沒有獨立容器——`backend/Dockerfile`
先用 `node:22-alpine` 階段 `npm ci && npm run build`，再把 `frontend/dist` 複製進後端映像，由 FastAPI 直接提供
（`/assets/*` 長效快取，其餘非 `/api` 的 `GET` 路徑回 `index.html`；未匹配的 `/api/...` 仍回 JSON 404）。

`backend` 服務啟動時會先跑 `alembic upgrade head` 再起 uvicorn（帶 `--proxy-headers`），
並把 `.env` 裡的 `DATABASE_URL` 覆寫成容器網路內的 `db` 主機。資料以 bind mount 放在
`./data/pg_data` 與 `./data/media`，`docker compose down` 不會刪除它們。

#### Docker 與模型檔

映像需要 VAD 與聲紋模型（silero VAD 與 CAM++ 兩個 `.onnx`）。`backend/Dockerfile` 在建置時跑
`scripts/fetch_models.py` 從上游下載並校驗 sha256（登記在 `backend/keyasr/pipeline/mai/models.py`），
不符就讓建置失敗——上游若再次更新檔案，要先驗證新檔再更新登記的 sha256。本機的 `models/` 不進版控，
也不會被送進建置 context。

### 7. 轉檔 pipeline 與 worker

轉檔由**同進程的 worker 執行緒**跑：服務啟動時 `keyasr/main.py` 的 lifespan 會呼叫
`keyasr.worker.runner.start_worker()`，開 `WORKER_CONCURRENCY` 個取件執行緒（用
`FOR UPDATE SKIP LOCKED` 取 `queued` 的 job）再加一個每小時的清理執行緒。
`WORKER_ENABLED=false` 就完全不啟動（測試即如此）。啟動時會看到：

```
INFO  keyasr.worker  keyasr-worker-0 開始輪詢佇列（每 1.0 秒）
INFO  keyasr.worker  worker 啟動完成：1 個取件執行緒 + 1 個清理執行緒（pipeline=openrouter）
```

| 變數 | 預設 | 作用 |
| --- | --- | --- |
| `WORKER_ENABLED` | `true` | 關掉就只有 API，沒有人處理佇列 |
| `WORKER_CONCURRENCY` | `1` | 取件執行緒數（同時處理幾筆 job） |
| `WORKER_POLL_SECONDS` | `1` | 佇列沒東西時的輪詢間隔 |
| `WORKER_HEARTBEAT_SECONDS` | `30` | 心跳間隔；啟動時心跳超過 3 倍的 `processing` 會被判 `failed` / `worker_lost` |
| `RETRY_WINDOW_HOURS` | `24` | 失敗後媒體保留多久供重試，過期由清理排程刪除 |
| `PIPELINE_IMPL` | `openrouter` | `openrouter`＝真的轉檔；`fake`＝固定示範稿（測試用） |
| `FAKE_PIPELINE_SECONDS` | `30` | 假 pipeline 跑多久（測試設 0） |
| `OPENROUTER_TIMEOUT_SECONDS` | `600` | 單一 OpenRouter 請求逾時（2621 s 的片段實測 15 s 回來） |
| `MODELS_DIR` | `./models` | VAD / 聲紋模型目錄（`scripts/fetch_models.py` 下載到這裡） |

#### 兩個實作

`PIPELINE_IMPL=fake`（只給測試與離線展示）跑 `keyasr/pipeline/fake.py`：不呼叫任何外部服務，跑滿
`FAKE_PIPELINE_SECONDS` 秒後寫入一份固定的 12 句 / 3 位語者示範逐字稿，`actual_cost_usd = 0.500000`。

`PIPELINE_IMPL=openrouter`（預設）跑 `keyasr/pipeline/openrouter.py`，真的送 `microsoft/mai-transcribe-2.5`（請求上限沿用 mai-transcribe-2 的實測值，未對 2.5 重測）
（零件在 `keyasr/pipeline/mai/`，移植自 transcribe-poc）：

1. ffmpeg 整檔解成 16 kHz PCM（stage `decoding`；3 小時約 1 GB 記憶體）
2. silero VAD 切出語音 spans（`detecting_speech`）
3. 打包成 ≤ 2621 s 的片段：合併相鄰語音但不跨 30 s 以上的靜音，仍超過就等分。
   上限是 15 MiB 請求牆 ÷ 48 kbps 導出來的，且不准超過實測驗證過的長度
4. 每片編成 48 kbps CBR mp3 → OpenRouter（`transcribing`，進度依片數分攤；5xx / 429 最多重試 3 次）
5. 多片時用 CAM++ 聲紋把片內講者號碼對齊成全檔號碼（`diarizing`）。合併失敗不算失敗：
   退回 `SPEAKER_{片}-{號}` 的揭露標籤，已付費的逐字稿不會丟
6. 字級結果依標點與換人組句 → 寫入 DB（`writing_segments`）

行為對應 `pipeline/base.py` 的契約：
- 取消檢查點在解碼前、VAD 前、每片送出前、合併前、回傳前。
- 錯誤碼：ffmpeg 讀不懂 → `unreadable_media`；OpenRouter 失敗 → `upstream_error`；
  缺模型檔、片段超過驗證長度 → `internal_error`；擁有者沒設 key → `openrouter_key_missing`（都在花錢之前擋下）。
  OpenRouter 的 `401` / `402` / `403` 分別對應 `openrouter_key_invalid` / `insufficient_credits` /
  `key_limit_exceeded`，這幾個都可以在儲值或換 key 後重試；多片音訊中途被拒時，已付費的片數會寫進失敗 job 的 `actual_cost_usd`。
  每個 job 一律用**擁有者**的 key。
- 語者標籤：合併成功或單片 → `SPEAKER_00`…（依首次開口排序）；使用者之後可自行命名。
- 成本：回應有 `usage.cost` 就加總寫進 `actual_cost_usd`；沒有就用實際送出秒數 ×
  目前的單價（取自 OpenRouter，取不到退回 `PRICE_PER_AUDIO_MINUTE_USD`）。`openrouter_generation_id` 是各片回應 `id` 以逗號串接。
- 語言：`language_hint`（如 `zh-TW`）取主要子標籤送出；自動偵測時不送 `language`。
- 繁體：模型對中文一律回**簡體**（`language` 送 `zh` 或 `zh-TW` 都一樣，2026-09-18 實測），
  所以中文結果會用 OpenCC `s2tw` 轉成台灣繁體字形（不做用語轉換，例如「软件」→「軟件」），除非 `language_hint` 明講簡體
  （`zh-CN` / `zh-Hans` / `zh-SG`）。見 `pipeline/mai/hanzi.py`。
- OpenRouter 的轉寫回應**沒有** `id` 欄位（實測），所以 `openrouter_generation_id` 目前會是空的；
  `usage.cost` 有回，`actual_cost_usd` 用的是它。
- 整檔沒有語音 → 成功但 0 句、成本 0。

#### 啟用真的 pipeline

```bash
# 下載 silero VAD 與 CAM++ 聲紋模型到 MODELS_DIR（約 30 MB，校驗 sha256）
uv run scripts/fetch_models.py
# PIPELINE_IMPL 預設已是 openrouter；轉檔用的是「使用者自己的」key，
# 登入後到「設定 → OpenRouter key」填入，不需要在 .env 放任何 OpenRouter key
```

系統要有含 `libmp3lame` 的 ffmpeg（Homebrew 與 Debian 套件都有）。Docker 映像在建置時就把
模型烘進 `/app/models`，容器啟動不必連外抓。

### 8. curl 走一遍（登入 → 上傳 → 轉檔 → 逐字稿 → 匯出）

```bash
BASE=http://localhost:8000/api/v1
FILE=./meeting.wav                       # 換成你的音檔
SIZE=$(wc -c < "$FILE" | tr -d ' ')

# 0) 登入。初始管理者的 must_change_password = true，得先改密碼才能用其他端點
T0=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
      -d '{"username":"admin","password":"bigdata3.12"}' | jq -r .access_token)
curl -s -X POST $BASE/auth/me/password -H "Authorization: Bearer $T0" \
     -H 'Content-Type: application/json' \
     -d '{"current_password":"bigdata3.12","new_password":"your-new-password-12"}'
TOKEN=$(curl -s -X POST $BASE/auth/login -H 'Content-Type: application/json' \
      -d '{"username":"admin","password":"your-new-password-12"}' | jq -r .access_token)
AUTH="Authorization: Bearer $TOKEN"

# 0.5) 先存自己的 OpenRouter key（沒設 key 時 POST /jobs 會回 409 openrouter_key_missing）
curl -s -X PUT $BASE/me/openrouter-key -H "$AUTH" -H 'Content-Type: application/json' \
     -d '{"key":"sk-or-v1-…"}'

# 1) 建立 job（回分塊參數；dictionary_group_ids 必填，[] = 不使用詞彙表；此時依 size_bytes 粗估成本，只是提示）
JOB=$(curl -s -X POST $BASE/jobs -H "$AUTH" -H 'Content-Type: application/json' \
  -d "{\"original_filename\":\"$(basename "$FILE")\",\"mime_type\":\"audio/wav\",\"size_bytes\":$SIZE,\"language_hint\":\"zh-TW\",\"dictionary_group_ids\":[]}")
JOB_ID=$(echo "$JOB" | jq -r .job.id)
CHUNK=$(echo "$JOB"  | jq -r .upload.chunk_size)     # 預設 8 MB

# 2) 上傳分塊（可亂序、可併發、重送冪等）。小於一塊就只傳第 0 塊：
curl -s -X PUT $BASE/jobs/$JOB_ID/chunks/0 -H "$AUTH" \
     -H 'Content-Type: application/octet-stream' --data-binary @"$FILE"
# → {"received_chunks":1,"chunk_count":1,"received_bytes":160044,"size_bytes":160044}

# 3) 完成上傳：checksum → ffprobe 取時長 → 精算預估 → queued
SHA=$(shasum -a 256 "$FILE" | cut -d' ' -f1)
curl -s -X POST $BASE/jobs/$JOB_ID/complete -H "$AUTH" -H 'Content-Type: application/json' \
     -d "{\"checksum_sha256\":\"$SHA\"}" | jq '{status, duration_ms, estimated_cost_usd}'
# → {"status":"queued","duration_ms":5000,"estimated_cost_usd":"0.000167"}

# 4) 輪詢（列表頁每 3 秒；欄位刻意極少）
curl -s "$BASE/jobs/status?ids=$JOB_ID" -H "$AUTH"
# → {"items":[{"status":"processing","progress_pct":66,"progress_stage":"transcribing",…}]}
# 轉檔完成後 → status = succeeded、actual_cost_usd = 實際成本（PIPELINE_IMPL=fake 時固定 "0.500000"）
# 若 OpenRouter 擋下（餘額不足 / key 上限用完 / key 失效），status = failed，error.code 見 API.md §6.2，處理後可重試

# 5) 逐字稿（語者永遠回完整清單，句子可分頁）
curl -s "$BASE/jobs/$JOB_ID/transcript?limit=500&offset=0" -H "$AUTH" | jq '.total_segments, .speakers'

# 6) 匯出 Markdown（Content-Disposition 用 RFC 5987 的 filename*）
curl -s "$BASE/jobs/$JOB_ID/export?format=md" -H "$AUTH" -o transcript.md
```

轉檔成功的那一刻原始媒體檔就被刪掉（`storage_path = NULL`、`media_available = false`），
逐字稿與成本永久保留 —— **保留原始檔是使用者自己的責任**。

### 常用指令

| 指令 | 用途 |
| --- | --- |
| `docker compose up -d db` | 只起資料庫 |
| `uv sync` | 安裝 / 更新相依 |
| `uv run alembic -c backend/alembic.ini upgrade head` | 套用 migration |
| `uv run alembic -c backend/alembic.ini downgrade base` | 還原（會刪光 schema） |
| `uv run uvicorn keyasr.main:app --reload --port 8000 --proxy-headers --forwarded-allow-ips 127.0.0.1` | 開發伺服器（port 見 `KEYASR_BACKEND_PORT`） |
| `uv run pytest backend/tests -q` | 測試 |

---

## 環境變數

`.env` 放在 repo 根目錄，後端、docker compose 與 vite 共用。

### 連接埠

對主機發布的 port 全部可設定，不設就用預設值。這幾個變數 **不是後端設定**
（`keyasr.settings.Settings` 不讀它們，所以不在 `API.md` §12 裡）——
`docker-compose.yml` 的 `ports:` 與 `frontend/vite.config.ts` 直接讀 `.env`。

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `KEYASR_DB_PORT` | `5432` | Postgres 對主機發布的 port（只綁本機） |
| `KEYASR_BACKEND_PORT` | `8000` | 後端對主機發布的 port；**同時是 UI 的 port**（host nginx 轉進來的目標），也是 vite dev server 的 `/api` 代理目標 |
| `KEYASR_BIND_ADDR` | `127.0.0.1` | 後端 port 發布的位址。**預設只綁本機**，不要改成 `0.0.0.0`（見「host nginx」） |
| `KEYASR_DEV_PORT` | `5173` | vite dev server 的 port |
| `TRUSTED_PROXY_IPS` | compose 內 `*`；直接開發 `127.0.0.1` | uvicorn `--forwarded-allow-ips` 的值（受信任的反向代理位址）。不是後端設定，由啟動參數使用 |

容器**內部**的 port 維持固定（後端 `8000`）。那一層只有 compose 網路看得到，改它不解決任何實際衝突。
`db` 也只發布在 `127.0.0.1`，資料庫不該對外。

改了 `KEYASR_DEV_PORT` 記得同步改 `CORS_ORIGINS` —— 前後端分開跑時，
dev server 的 origin 不在白名單裡會被 CORS 擋掉。

### 後端設定

變數名與 `docs/backend/API.md` §12 一致。

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `DATABASE_URL` | — | `postgresql+psycopg://user:pass@host:5432/keyasr` |
| `TEST_DATABASE_URL` | `…/keyasr_test` | pytest 用；不存在會自動建立 |
| `JWT_SECRET` | — | HS256 金鑰，最少 32 bytes，**每個環境不同** |
| `JWT_ACCESS_TTL_SECONDS` | `900` | Access token 存活 |
| `JWT_REFRESH_TTL_SECONDS` | `1209600` | Refresh token 存活（14 天） |
| `OPENROUTER_KEY_SECRET` | — | **必填。** 加密使用者 OpenRouter key 的 Fernet 金鑰（產生指令見上）。**請備份**；遺失或更換會讓所有人已存的 key 失效 |
| `KEY_STATUS_CACHE_SECONDS` | `60` | 使用者 key 餘額 / 用量的快取秒數 |
| `OPENROUTER_BASE_URL` | `https://openrouter.ai/api/v1` | |
| `TRANSCRIBE_MODEL` | `microsoft/mai-transcribe-2.5` | OpenRouter 的模型 id（含供應商前綴） |
| `OPENROUTER_TIMEOUT_SECONDS` | `600` | 單一轉寫請求的逾時 |
| `MODELS_DIR` | `./models` | VAD / 聲紋模型目錄；相對路徑以 repo 根目錄為基準 |
| `PRICE_PER_AUDIO_MINUTE_USD` | `0.0016667` | **後備單價**（= 0.10 USD／小時）：平時單價取自 OpenRouter，取不到才用這個 |
| `PRICING_CACHE_SECONDS` | `3600` | OpenRouter 單價的快取秒數 |
| `ESTIMATE_BITRATE_KBPS` | `128` | `POST /jobs` 粗估用的假設位元率 |
| `MEDIA_ROOT` | `/var/lib/keyasr/media` | 暫存媒體根目錄；相對路徑以 repo 根目錄為基準（compose 內為 `./data/media` 的 bind mount） |
| `FRONTEND_DIST_DIR` | `./frontend/dist` | 打包後的前端目錄，由後端提供；不存在就不掛（純後端開發） |
| `MAX_UPLOAD_BYTES` | `5368709120` | 單檔上限（5 GB） |
| `UPLOAD_CHUNK_SIZE` | `8388608` | 分塊大小（8 MB） |
| `UPLOAD_EXPIRY_HOURS` | `24` | 上傳工作階段存活 |
| `RETRY_WINDOW_HOURS` | `24` | 失敗後媒體保留多久以供重試 |
| `ALLOWED_MIME_TYPES` | 12 種音視訊型態 | 逗號分隔 |
| `WORKER_ENABLED` | `true` | 是否啟動同進程 worker（測試設 `false`） |
| `WORKER_CONCURRENCY` | `1` | 同時處理的 job 數 |
| `WORKER_HEARTBEAT_SECONDS` | `30` | 心跳間隔 |
| `WORKER_POLL_SECONDS` | `1` | 佇列輪詢間隔 |
| `PIPELINE_IMPL` | `openrouter` | `openrouter`＝真的 mai-transcribe-2.5（見 §7）；`fake`＝固定示範逐字稿，測試用 |
| `FAKE_PIPELINE_SECONDS` | `30` | 假 pipeline 的執行秒數 |
| `EXPORT_TIMEZONE` | `Asia/Taipei` | Markdown 匯出的中繼資料時區 |
| `INIT_ADMIN_USERNAME` | — | 初始管理者帳號（只在 `users` 表為空時建立） |
| `INIT_ADMIN_PASSWORD` | — | 初始管理者密碼 |
| `CORS_ORIGINS` | — | 逗號分隔；前後端分開部署時才需要 |

> `INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD` 取代舊的 `USERNAME` / `PASSWORD`。
> `USERNAME` 在 Windows 與部分 shell 是既有的系統環境變數，沿用原名會讓 `.env`
> 那一行被靜默忽略（`DB.md` §7）。

---

## Frontend

React 18 + Vite + TypeScript + Tailwind **3**（不是 v4）+ 手寫的 shadcn 風格原件（Radix）。
設計 token 與 class 字串全部照 `docs/frontend/DESIGN-SYSTEM.md`，版面照 `docs/frontend/LAYOUT.md`。
**淺色主題、沒有深色模式切換。**

### 快速上手

```bash
cd frontend
npm install
npm run dev            # 預設 http://localhost:5173，vite 把 /api 代理到 http://localhost:8000
```

後端請另外照上面的「後端開發快速上手」跑起來。開發帳密取自 `.env` 的 `INIT_ADMIN_USERNAME` / `INIT_ADMIN_PASSWORD`（`.env.example` 的值只是占位，請改掉；本文範例以 `admin` / `bigdata3.12` 代稱）
（首次登入會被導到強制改密碼頁）。

| 指令 | 用途 |
| --- | --- |
| `npm run dev` | 開發伺服器（`KEYASR_DEV_PORT`，`/api` → `localhost:${KEYASR_BACKEND_PORT}`） |
| `npm run build` | `tsc -b && vite build` → `dist/` |
| `npm run typecheck` | `tsc -b`，只檢查不輸出 |
| `npm test` | vitest（jsdom + @testing-library/react） |
| `npm run test:watch` | vitest watch 模式 |
| `npm run preview` | 預覽 build 產物 |

### 目錄

```
frontend/src/
├── app/
│   ├── App.tsx           QueryClientProvider / AuthProvider / TooltipProvider / Toaster
│   ├── router.tsx        路由表（LAYOUT §3）
│   ├── guards.tsx        RequireAuth / RequirePasswordChange / RequireAdmin
│   └── shell/            RootFrame・Header・NavPills・KeyStatusIndicator・LanguagePicker・UserMenu
├── components/
│   ├── ui/               鎖定的共用層（DESIGN-SYSTEM §8 的 class 契約），設定好就不再逐案修改
│   └── shared/           Logo・StatusPill・EmptyState・ListFilterBar・Duration・Money…
├── features/             auth / jobs / dictionary / users / settings
├── lib/
│   ├── api/              每個 API 群組一個模組，型別由 zod schema 推導
│   ├── format.ts         時長、金額、相對時間
│   ├── polling.ts        LAYOUT §8 的輪詢規則
│   ├── message.ts        toast helper（固定 2500ms）
│   ├── labels.ts         status / stage / error code 對照
│   └── i18n.ts           react-i18next
└── locales/              zh-TW.json（主要）+ en.json（fallback）
```

### 幾條不能破的規則

- 內文 14px（`text-sm`），次要文字 `text-text-secondary`；邊框一律 `border-0.5 border-border-button`。
- 按鈕 / 輸入框 / select 觸發器同為 32px 高（`h-8`）。
- **每個畫面恰好一顆 gradient primary**（`<Button>` 的 `default` / `primary` variant）。
- Focus ring 只在 `focus-visible`，滑鼠點擊不出現。
- 除 `StatusPill` 的狀態色票外，沒有 token 以外的顏色字面值 —— 不准出現 `gray-*`。
- 列表首次載入渲染**形狀相符的 skeleton**，不是 spinner、不是空白、不是空狀態圖。
- 所有 UI 字串走 i18n，**新增 key 必須同時補齊 `zh-TW.json` 與 `en.json`**（缺 key 會在中文
  畫面裡渲染出一句英文，沒有任何建置步驟會擋下來）。
- 輪詢在所有 job 完成時必須真的停下來（`lib/polling.ts`）。

### Token 生命週期

`access_token` 只存在記憶體（`lib/api/client.ts` 的 module 變數），`refresh_token` 存
`localStorage` 的 `keyasr.refresh_token`。收到 `401` 時暫停 → 呼叫 `POST /auth/refresh` → 重放；
**同時間只允許一個 refresh 在飛**，否則平行請求會各自輪替並互相使對方失效
（`API.md` §2.2 的 `token_reuse_detected`）。

### 用 Docker 跑

前端不再有獨立容器。`backend/Dockerfile` 的第一階段（`node:22-alpine`）`npm ci` 後 `npm run build`，
產出的 `frontend/dist` 被複製進後端映像，由 FastAPI 提供；見上方「全部用 Docker 跑」。
分塊上傳（可能數 GB）需要的 `client_max_body_size 0` 與 `proxy_request_buffering off`
現在設定在 host 的 nginx（見「host nginx」），而不是容器裡。
