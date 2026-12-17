# `keyasr.api` — router 與依賴的使用方式

給後續加入端點的人（特別是 Agent C 的 `jobs` / `transcripts`）。

## 1. 建立 router：用工廠，不要自己 `APIRouter()`

```python
from keyasr.api.deps import protected_router, admin_router

router = protected_router(prefix="/jobs", tags=["jobs"])       # 需要登入
admin  = admin_router(prefix="/users", tags=["users"])          # 需要 role = admin
```

`protected_router()` 等同於

```python
APIRouter(dependencies=[
    Depends(get_current_user),          # Bearer JWT → 重新從 DB 讀 user
    Depends(require_password_changed),  # must_change_password 閘門
    Depends(default_rate_limit),        # 300 次 / 分鐘 / 使用者
])
```

`admin_router()` 再多一個 `Depends(require_admin)`（失敗回 `403 forbidden`）。

自己再加 router 層依賴時傳 `dependencies=[...]`，工廠會把它接在預設清單後面。

### 為什麼不要自己開 `APIRouter()`

`must_change_password = true` 時除了 `GET /auth/me`、`POST /auth/me/password`、
`POST /auth/logout` 之外所有端點都必須回 `403 password_change_required`
（API.md §2.6）。用工廠建立 router 就自動涵蓋，漏掉一個端點就是一個安全缺口。
那三個豁免端點寫在 `keyasr/api/auth.py`，用的是原生 `APIRouter` 並在需要閘門的
端點上單獨掛 `Depends(require_password_changed)`。

## 2. 在端點裡取得使用者與 DB

```python
from keyasr.api.deps import CurrentUser, AdminUser, DbSession, ClientIp, UserAgent

@router.get("/{job_id}")
def get_job(job_id: uuid.UUID, user: CurrentUser, db: DbSession) -> dict:
    ...
```

`CurrentUser` 與 router 層的 `Depends(get_current_user)` 是同一個依賴，
FastAPI 在同一個請求內會快取，所以只會查一次資料庫。

`DbSession` 就是 `keyasr.db.session.get_db`：一個請求一個 `Session`，
例外時自動 rollback。**要寫入時請自己 `db.commit()`。**

## 3. 錯誤

只用 `ApiError`：

```python
from keyasr.api.errors import ApiError
raise ApiError(409, "not_retryable", "只有失敗的工作可以重試。", details={...})
```

handler 會輸出 `{"error": {"code", "message", "details"}}`。
`RequestValidationError`（422，code `validation_error`）與 `HTTPException`
也被包成同一個信封，不需要另外處理。`message` 一律繁體中文。

## 4. 速率限制

```python
from keyasr.api.deps import jobs_status_rate_limit, rate_limit

@router.get("/status", dependencies=[Depends(jobs_status_rate_limit)])   # 60 次 / 分鐘
...

my_limit = rate_limit("segments_bulk", 30, 60)   # 自訂規則
```

超限時回 `429` 並帶 `Retry-After` 標頭。測試要重置計數時呼叫
`keyasr.services.ratelimit.get_limiter().clear()`。

## 5. 分頁與搜尋

```python
from keyasr.api.deps import PageParam, PageSizeParam, normalize_search

page: PageParam = 1                  # ge=1
page_size: PageSizeParam = 20        # 1..100
q = normalize_search(q)              # 少於 2 字元 → 422（不靜默忽略）
```

## 6. 註冊 router

`keyasr/main.py` 的 `create_app()` 裡：

```python
app.include_router(jobs_api.router, prefix=API_PREFIX)     # API_PREFIX = "/api/v1"
```

注意 `GET /jobs/status` 必須宣告在 `GET /jobs/{id}` 之前（API.md §6.3）。

## 7. 序列化約定

- 金額：`keyasr.utils.serialization.money()` → 六位小數字串（`"12.480000"`）
- 時間：`keyasr.utils.serialization.iso_z()` → `"2026-09-17T07:04:12.318Z"`
- 請求模型繼承 `keyasr.schemas.common.RequestModel`（`extra="forbid"`）
- 「省略」與「明確傳 null」用 `payload.model_fields_set` 區分

## 8. 存取規則：job 與逐字稿只有擁有者看得到

`/jobs/**`（含逐字稿、句子、語者、匯出、上傳）一律只有 job 的擁有者能讀寫，
**管理者也沒有例外**。取 job 一律用 `jobs_service.get_job_or_404(db, job_id, user)`，
條件是 `owner_id = user.id AND deleted_at IS NULL`；別人的 job 與不存在的 job
無法區分，都回 `404 job_not_found`（不回 403，避免洩漏 id 是否存在）。
`GET /jobs` 只列自己的工作，沒有 `owner_id` 參數（多給也會被忽略）；
`GET /jobs/status` 對別人的 id 靜默略過。擁有權檢查在所有其他檢查
（含 OpenRouter 金鑰檢查）之前。

## 9. OpenRouter key：一律取自 job 擁有者

沒有伺服器共用的 OpenRouter key，也沒有額度檢查（沒有 `402`）。每位使用者的 key 以 Fernet
加密存在 `users`，只能經 `keyasr.services.openrouter_keys` 讀寫：

```python
from keyasr.services import openrouter_keys

openrouter_keys.require_key(user)   # 取得明文；未設定（或解密失敗）→ 409 openrouter_key_missing
```

- 會花錢的端點（`POST /jobs`、`POST /jobs/{id}/complete`、`POST /jobs/{id}/retry`）一開頭就要
  `require_key(...)`，**用的是 job 擁有者的 key**，不是 `CurrentUser` 以外的任何人。
- **key 的明文不得進 log、例外訊息、audit log 或任何回應。** 明文只存在於 `PUT /me/openrouter-key`
  的請求本身與送往 OpenRouter 的 `Authorization` header。回給前端的只有 `hint`（遮罩後）。
- 管理者不能讀、也不能設定別人的 key；使用者列表只帶 `openrouter_key_configured`。
- 單價一律走 `keyasr.services.pricing.current_price()`（快取；取不到退回
  `PRICE_PER_AUDIO_MINUTE_USD`），不要直接讀設定值。

## 10. 未匹配的路徑

後端同時提供打包後的前端（`keyasr/web.py`，必須最後掛載）。API router 先匹配；走到 SPA
catch-all 的 `/api/...` 路徑，以及任何非 `GET` / `HEAD` 的方法，一律回 JSON
`404 not_found`，不會落到 `index.html`。缺少的 `/assets/*` 回 `404`。
