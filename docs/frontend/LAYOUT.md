# KEYASR — 前端版面設計

**版本：** 2026-12-17（AcuPinchure Edition）・ **前提：** 本文件的每一條視覺規則都來自 `docs/frontend/DESIGN-SYSTEM.md`，以下以 §n 標注其章節。

本文件描述**畫面長什麼樣、由哪些元件組成、狀態怎麼對應**。它不重複 DESIGN-SYSTEM 的 token 值與 class 字串 — 遇到衝突以 DESIGN-SYSTEM 為準。API 合約見 `docs/backend/API.md`，資料模型見 `docs/backend/DB.md`。

---

## 1. 技術棧

照 DESIGN-SYSTEM §1 原樣採用，不自行替換：

```
React 18 + Vite + Tailwind 3（不是 v4）+ shadcn/ui
├── @tanstack/react-query      資料抓取與輪詢（refetchInterval）
├── react-hook-form + zod      所有表單與驗證
├── react-router               路由
├── lucide-react               唯一的圖示集（§9）
├── sonner                     Toast，2500ms（§8.11）
├── clsx + tailwind-merge      cn() helper（§1）
└── @fontsource-variable/inter 自架字型，不走 Google Fonts CDN（§2）
```

**進場順序照 §14 的 bring-up checklist：** `postcss.config.cjs` → `tailwind.config.js` → `theme.css` → 字型 → 全域 reset → `lib/utils.ts` → shadcn 原件（換掉 class 字串）→ shell。

需要 scaffold 的 shadcn 原件：`button` `input` `textarea` `select` `card` `dialog` `table` `badge` `tabs` `form` `label` `skeleton` `tooltip` `dropdown-menu` `checkbox` `switch` `progress` `alert-dialog` `popover`。

### 1.1 目錄結構

```
frontend/src/
├── app/
│   ├── router.tsx            路由表（§3）
│   ├── shell/                Header / RootFrame / NavPills / KeyStatusIndicator（§4）
│   └── guards.tsx            RequireAuth / RequireAdmin / RequirePasswordChange
├── components/
│   ├── ui/                   shadcn 產出，鎖定的共用層 — 設定好就不再逐案修改（§8 開頭）
│   └── shared/               Logo、StatusPill、EmptyState、ListFilterBar、Duration、Money
├── features/
│   ├── auth/
│   ├── jobs/                 列表 + 上傳 + 結果檢視
│   ├── dictionary/           詞彙表頁（群組側欄、詞彙表格、成員編輯器、拖放）
│   ├── users/                管理者的使用者管理
│   └── settings/             個人資料 / 密碼 / OpenRouter key 三個分頁
├── lib/
│   ├── api/                  每個 API 群組一個模組，回傳型別由 zod schema 推導
│   ├── utils.ts              cn()
│   ├── format.ts             毫秒 → HH:MM:SS、金額、相對時間
│   └── polling.ts            §8 的輪詢規則，集中一處
└── locales/
    ├── zh-TW.json            主語言
    └── en.json               fallback
```

`components/ui/` 是**鎖定的共用層** — 依 §8 把 class 字串設定好之後，就只透過 `className` 與 props 包裝，不再逐案修改內部。這讓日後與平台前端互相移植時不會分岔。

---

## 2. 適用範圍

`FEATURE.md` 明列不在範圍內，本文件因此**沒有**下列畫面，請勿自行補上：

| 不做 | 影響 |
| --- | --- |
| 媒體預覽與時間戳跳轉 | 結果頁**沒有播放器欄**。版面因此是「主欄 + 窄側欄」而非常見的「播放器 + 逐字稿」雙欄。 |
| 逐字稿分享給其他使用者 | 逐字稿**只有擁有者看得到**（管理者也一樣）。列表頁只有自己的 job，沒有「擁有者」欄或篩選。 |
| 轉檔 pipeline 本身 | 前端只消費 `status` / `progress_pct` / `progress_stage`，不理解它們的內部意義。 |

---

## 3. 路由與權限

| 路徑 | 畫面 | 權限 | Shell |
| --- | --- | --- | :---: |
| `/login` | 登入 | 公開 | ✗ |
| `/change-password` | 強制改密碼 | 已登入且 `must_change_password` | ✗ |
| `/` | 轉檔工作列表 | 已登入 | ✓ |
| `/jobs/new` | 上傳 | 已登入 | ✓ |
| `/jobs/:id` | 結果檢視與編輯 | 已登入 | ✓ |
| `/dictionary` | 詞彙表（群組與詞彙） | 已登入 | ✓ |
| `/admin/users` | 使用者管理 | `role = admin` | ✓ |
| `/settings` | 個人設定（`?tab=profile|password|openrouter`） | 已登入 | ✓ |

三層守衛，由外而內：

1. **`RequireAuth`** — 無有效 session 導向 `/login`，並把原路徑存進 `?next=`，登入後跳回。
2. **`RequirePasswordChange`** — `must_change_password` 為真時，除 `/change-password` 外一律導向該頁。對應 `API.md` §2.6 的 `403 password_change_required`。初始管理者第一次登入必定走到這裡。
3. **`RequireAdmin`** — 非管理者存取 `/admin/*` 時**導向 `/` 並顯示一則 toast**，不顯示 403 頁。理由：這條路徑只可能由手動輸入網址或舊書籤觸發，把人送回有用的畫面比展示錯誤有用。

管理者專屬的導覽項目（`nav-users`）對非管理者**不渲染**，不是渲染後禁用 — 禁用的項目只會讓人反覆點擊。

### 3.1 Token 生命週期

- `access_token` 存在記憶體（React state / module 變數），**不進 `localStorage`**。
- `refresh_token` 存 `localStorage`，因為要跨分頁與重新整理存活。
- 單一 axios / fetch 攔截器：收到 `401` 時暫停所有請求 → 呼叫 `POST /auth/refresh` → 成功則重放佇列中的請求，失敗則清空狀態導向 `/login`。**同時間只能有一個 refresh 在飛**，否則多個平行請求會各自觸發輪替並互相使對方失效（`API.md` §2.2 的 `token_reuse_detected`）。

---

## 4. App Shell

照 DESIGN-SYSTEM §7.1 原樣：

```tsx
<div className="size-full grid grid-rows-[auto_1fr] grid-cols-1 grid-flow-col">
  <Header className="px-5 py-4" />
  <main className="size-full overflow-hidden"><Outlet /></main>
</div>
```

`<main>` 的 `overflow-hidden` 是刻意的 — **每個頁面自己管理捲動區域**，不讓整份文件捲動。所有內部捲動區都要掛 `.scrollbar-auto`（§8.12）。

### 4.1 Header

三軌 grid（§7.2）：`grid grid-cols-[1fr_auto_1fr] items-center gap-8`，中間群組因此對齊**視窗**中線而非剩餘空間中線。

```
┌──────────────────────────────────────────────────────────────────────────────────────────┐
│ [logo] AcuPinchure Edition   ( 轉檔工作 │ 詞彙表 │ 使用者管理 )    ● key 剩 $12.40 ・ 中文 ・ (AC) │
└──────────────────────────────────────────────────────────────────────────────────────────┘
   左：§7.2 左段                  中：§7.3 nav pill                 右：§7.2 右段
```

**左**：`Logo` 元件連到 `/`。Logo 圖後接小字「AcuPinchure Edition」（`text-xs text-text-secondary`，`data-testid="logo-edition"`，**不走 i18n**，是產品名稱），header 與登入頁都顯示這個元件；再後接版本標 `text-xs text-text-secondary`（`data-testid="version-indicator"`）。瀏覽器分頁標題是 `KEYASR · AcuPinchure Edition`（`index.html`）。

**中**：nav pill group。

> §7.3 講的「少於三個區段就不要做滑動指示器」在這裡不適用：非管理者有兩項、管理者三項，一律用靜態分支（`isActive && '!text-bg-base brand-gradient border-b-2 border-b-accent-primary'`），不做滑動指示器。

| 項目 | 圖示 | 路徑 | 條件 |
| --- | --- | --- | --- |
| 轉檔工作 | `FileAudio` | `/` | 一律顯示 |
| 詞彙表 | `BookText` | `/dictionary` | 一律顯示，位於「轉檔工作」與管理項目之間 |
| 使用者管理 | `Users` | `/admin/users` | `role = admin` |

「個人設定」在使用者選單裡（見下），不放在 nav pill。

**右**：`flex items-center justify-end gap-4`

1. **key 狀態指示器**（`key-status`，`KeyStatusIndicator`）— ghost 按鈕樣式的小 pill，前導一顆色點，資料來自 `GET /me/openrouter-key/status`（`staleTime` 60 秒）。點擊導向 `/settings?tab=openrouter`。`data-state` 反映狀態：

| 狀態（`data-state`） | 顯示 | 色調 |
| --- | --- | --- |
| `limited` | `key 剩 $X.XX`；剩餘低於上限 10% 轉警示，為負轉錯誤 | ok / warning / error |
| `unlimited` | 「無上限」 | ok |
| `missing`（`/auth/me` 的 `openrouter_key.configured = false`，不必打 status） | 「未設定 key」 | warning |
| `invalid`（status 回 `409 openrouter_key_invalid`） | 「key 失效」 | error |
| `unavailable`（上游不可用） | 「無法取得」 | 中性 |

   有資料時 hover 出 tooltip：已用（總計 / 今日 / 本月）、上限（無上限顯示「無上限」）、重置週期。
2. **語言下拉**（`language-picker`）— ghost 按鈕，`Languages` 圖示 `size-[1.15em] opacity-70` + 當前語言的自稱（`中文` / `English`）+ `ChevronDown` `size-[1em]`（§7.2、§12）。
3. **使用者選單**（`user-menu`）— avatar `size-8 ms-3`，dropdown 內含：顯示名稱與帳號（唯讀表頭）、「個人設定」、「登出」。

key 狀態放在 header 是刻意的：轉檔花的是使用者自己的 OpenRouter 額度，在按下「開始轉檔」之前應該隨時看得到這把 key 還剩多少、有沒有設定，而不是等到轉檔被 OpenRouter 擋下來才知道。

### 4.2 頁面容器

`<div className="size-full px-5 py-3 overflow-auto scrollbar-auto" />`（§7.4）。列表類頁面不套這個容器，改用 §7.5 的 article/header/footer 三段式自行管理捲動。

---

## 5. 逐頁版面

### 5.1 登入 `/login`

不套 shell。整頁置中單卡。

```
                    ┌──────────────────────────────┐
                    │        [KEYLM logo]          │
                    │                              │
                    │  帳號                         │
                    │  ┌────────────────────────┐  │  h-8 input（§8.2）
                    │  └────────────────────────┘  │
                    │  密碼                         │
                    │  ┌────────────────────────┐  │
                    │  └────────────────────────┘  │
                    │                              │
                    │  ┌────────────────────────┐  │  gradient primary（§8.1）
                    │  │          登入           │  │  block，h-10
                    │  └────────────────────────┘  │
                    └──────────────────────────────┘
                         w-[360px]，Card（§8.5）
```

- 送出中用 `<Button loading>`（§8.11），不另外蓋遮罩。
- 錯誤顯示在卡片內、按鈕上方，`text-sm text-state-error`。**不用 toast** — 登入失敗是表單層級的錯誤，訊息應該留在畫面上而不是 2.5 秒後消失。
- `401 invalid_credentials` → 「帳號或密碼錯誤」。**不區分帳號是否存在**，與後端行為一致（`API.md` §2.1）。
- `403 account_disabled` → 「此帳號已停用，請聯絡管理者」。
- `429 too_many_attempts` → 「嘗試次數過多，請於 N 分鐘後再試」，並禁用送出鍵至 `Retry-After`。
- 語言切換器放在卡片下方，`text-xs text-text-secondary` — 登入頁沒有 header，但使用者可能需要先換語言才看得懂。

`data-testid`：`auth-form` `auth-username` `auth-password` `auth-submit` `auth-error`

### 5.2 強制改密碼 `/change-password`

同 5.1 的置中卡版型。三個欄位（目前密碼 / 新密碼 / 確認新密碼）+ 一顆 gradient 送出鍵。

頂部一段說明文字（`text-sm text-text-secondary`）：初始管理者情境顯示「這是系統建立的初始帳號，請先設定新密碼」；管理者重設密碼的情境顯示「管理者已重設您的密碼，請設定新密碼」。兩者靠 `must_change_password` 無法區分，改由後端在 `GET /auth/me` 帶回的 `role` 與 `last_login_at IS NULL` 判斷。

成功後撤銷所有 session（`API.md` §2.6），顯示 toast 並導向 `/login`。

### 5.3 轉檔工作列表 `/`（主畫面）

照 §7.5 的標準列表頁骨架。**資料是列狀的，所以用 `<Table>`（§8.7）而非卡片網格** — §7.5 自己就寫明 *jobs are usually row-shaped*。

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  轉檔工作         [🔍 搜尋標題…] [狀態 ▾] [排序 ▾]           [＋ 新增轉檔] │ ← px-5 pt-8 mb-4
├──────────────────────────────────────────────────────────────────────────────┤
│  標題            狀態      時長      語者  成本      建立時間          ⋯  │ ← font-normal text-text-secondary
├──────────────────────────────────────────────────────────────────────────────┤
│  九月部門會議    ●轉檔中   1:15:21    —    $0.15*   3 分鐘前         ⋯  │
│  客戶訪談 A      ●已完成   0:42:10    3    $0.07    昨天 14:02       ⋯  │
│  週會 0910       ●失敗     0:31:44    —    —        9/10            ⋯  │
│  新專案簡報      ●上傳中   —          —    —        剛剛             ⋯  │
├──────────────────────────────────────────────────────────────────────────────┤
│                                              ‹ 1 2 3 … 7 ›                    │ ← px-5 py-4
└──────────────────────────────────────────────────────────────────────────────┘
```

外框：`<article className="size-full flex flex-col" data-testid="jobs-list">`，表格區 `flex-1 overflow-auto px-5 scrollbar-auto`，footer 放分頁。

| 欄位 | 內容 | 備註 |
| --- | --- | --- |
| 標題 | `title`，下方 `text-xs text-text-secondary` 顯示 `original_filename` | 點整列進 `/jobs/:id` |
| 狀態 | `<StatusPill>` | **固定 `w-[75px]`**（§8.8）— 否則狀態每 3 秒變一次會讓整欄左右跳動 |
| 時長 | `duration_ms` → `H:MM:SS` | 尚未 probe 時顯示 `—` |
| 語者 | `speaker_count` | 未完成顯示 `—` |
| 成本 | `actual_cost_usd`，未完成則顯示 `estimated_cost_usd` 並加註記號與 tooltip「預估值」 | 右對齊，等寬數字。失敗的 job 若已有 `actual_cost_usd`（多片音訊中途被 OpenRouter 拒絕）也照實顯示 |
| 建立時間 | 24 小時內相對時間，超過則絕對時間 | hover 出完整時間戳 |
| `⋯` | dropdown：重新命名 / 匯出 Markdown / 重試 / 取消 / 刪除 | 依 `status`、`can_retry` 決定顯示哪些 |

**進行中的列**：狀態 pill 右側接一條細進度條（`progress_pct`），`h-1 rounded-full bg-bg-card`，內層 `brand-gradient`。上傳中的列進度來自前端自己的上傳進度，不是伺服器的 `progress_pct`。

**篩選列**：搜尋（debounce 300ms，**最少 2 字元**才送出 — 對應 `API.md` §1.2）、狀態多選、排序。列表只有自己的 job，所以沒有擁有者篩選。所有條件同步到 URL query string，讓網址可分享、可用瀏覽器上一頁回到上一組條件。

**首次載入渲染 skeleton，不是 spinner 也不是空狀態**（§8.11、§15）。判定沿用平台寫法：

```ts
if (isLoading && !data?.items.length && !searchString) return <JobsListSkeleton />;
```

Skeleton 形狀要對得上真實表格 — 一列標頭骨架 + 8 列資料骨架，欄寬一致。

**空狀態**：從未有過任何 job → 虛線卡 CTA（§8.11）「還沒有任何轉檔工作」+ 一顆「新增轉檔」。搜尋無結果 → 置中圖示 + `text-text-secondary text-sm`「找不到符合的項目」+ 清除條件連結，**不顯示 CTA**（使用者要的是改條件，不是新建）。

唯一的 gradient primary 是「＋ 新增轉檔」（§15：每個畫面只能有一顆）。

`data-testid`：`jobs-list` `jobs-filter-bar` `jobs-search` `jobs-status-filter` `jobs-new-button` `job-row` `job-status-pill` `jobs-pagination`

### 5.4 上傳 `/jobs/new`

套 §7.4 的頁面容器，內容最大寬度 `max-w-3xl mx-auto`。

```
┌────────────────────────────────────────────────────────┐
│  ‹ 返回     新增轉檔                                    │
│                                                        │
│  ┌ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┐    │
│        [↑]  把影音檔拖曳到這裡，或點擊選擇檔案          │  虛線卡（§8.11）
│            支援 mp3 / m4a / wav / mp4 / mov …           │  border-dashed
│                  單檔上限 5 GB                          │  border-border-button
│  └ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ─ ┘    │
│                                                        │
│  待上傳（2）                                            │
│  ┌────────────────────────────────────────────────┐    │
│  │ 🎬 部門會議.mp4   700 MB   1:15:21   ~$2.28  ✕ │    │
│  │ ████████████████████░░░░░░░░░░  62%            │    │
│  ├────────────────────────────────────────────────┤    │
│  │ 🎵 訪談.m4a       120 MB   0:42:10   ~$1.26  ✕ │    │
│  │ ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░   待上傳         │    │
│  └────────────────────────────────────────────────┘    │
│                                                        │
│  語言 [自動偵測 ▾]  贅字 [照實逐字 ▾]  詞彙群組 [選擇 ▾]  │
│  將送出 24 個詞                                         │
│                                                        │
│  ⚠ 原始檔案在轉檔完成後即刪除，請自行保留備份。          │
│                                                        │
│  預估總花費 $0.19                                       │
│                            [取消]  [ 開始轉檔 ]         │
└────────────────────────────────────────────────────────┘
```

**流程與 `API.md` §5 的對應：**

1. 選檔後**只在瀏覽器端**讀取中繼資料（`<video>`/`<audio>` 元素的 `duration`）以顯示時長與預估花費。此時還沒有任何請求。
2. 按「開始轉檔」→ 對每個檔案 `POST /jobs` 取得 `chunk_size` / `chunk_count`。
3. 依 `chunk_size` 切塊，**同時最多 3 條連線**上傳 `PUT /jobs/{id}/chunks/{index}`。進度來自 `XMLHttpRequest.upload.onprogress`（`fetch` 沒有可靠的上傳進度事件）。
4. 全部送完 → `POST /jobs/{id}/complete` → 導向 `/`，該 job 出現在列表最上方。

**斷線續傳**：任一塊失敗則該塊重試 3 次（指數退避）。整體失敗時保留 job 與已上傳的塊，在列表頁該列顯示「繼續上傳」；使用者點進來後先 `GET /jobs/{id}` 拿 `upload.received_chunks`，**只補缺的塊**。

**離開頁面攔截**：上傳進行中時掛 `beforeunload`。

**OpenRouter key**：使用者沒設 key（`/auth/me` 的 `openrouter_key.configured = false`）時，頁首顯示警示（`upload-key-banner`：「尚未設定 OpenRouter key，無法轉檔」＋前往 `/settings?tab=openrouter` 的連結），「開始轉檔」停用。

**詞彙群組（必選）**：「詞彙群組」多選欄位（`upload-groups`，`GroupPicker`）與語言、贅字並列，套用整批。選項是各群組（附詞數）與互斥的「不使用詞彙表」（`group-none`）；**沒有預設值**，未選時「開始轉檔」停用並提示「請先選擇詞彙群組（或選『不使用詞彙表』）」。選定後顯示「將送出 N 個詞」（`upload-phrase-count`，前端依詞的 `group_ids` 取聯集去重計算）。沒有任何群組時引導到 `/dictionary`。對應 `POST /jobs` 必填的 `dictionary_group_ids`（`API.md` §5.1）。

**預估金額**：底部顯示預估總花費，單價取自 `GET /pricing`。若這把 key 有上限、且預估總額超過 `limit_remaining_usd`，顯示警示文字（`upload-limit-warning`）。**只是提示，不擋送出**；是否放行由 OpenRouter 決定（`API.md` §5.5）。

**批次遇到全域錯誤就停下**：逐檔 `POST /jobs` 時，若收到 `422 dictionary_group_not_found`（所選群組已不存在，會重抓詞彙表）或 `409 openrouter_key_missing`（會重抓登入者資訊），該批在第一個這類錯誤就停止，已出錯與尚未開始的檔案維持 `pending`，使用者修正（重新選群組或到設定頁填 key）後可再按「開始轉檔」續送，不會一檔檔各吃一次同樣的錯。

**「原始檔不保留」的警語是必要的**，`FEATURE.md` 明寫 *it is user's responsibility to keep the files*。放在送出鍵正上方，`text-sm text-state-warning`，不是折疊起來的小字。

`data-testid`：`upload-page` `upload-dropzone` `upload-queue` `upload-queue-item` `upload-progress` `upload-language` `upload-clean` `upload-groups` `group-none` `upload-phrase-count` `upload-key-banner` `upload-limit-warning` `upload-submit` `upload-estimate`

### 5.5 結果檢視與編輯 `/jobs/:id`

**因為媒體預覽不在範圍內，這頁沒有播放器。** 版面是「寬主欄 + 窄側欄」。

#### 5.5.1 完成狀態

```
┌──────────────────────────────────────────────────────────────────────────┐
│ ‹ 返回   九月部門會議 ✎        ●已完成         [⋯]  [ 匯出 Markdown ]     │
├───────────────────────────────────────────────┬──────────────────────────┤
│ [🔍 在逐字稿中搜尋…]              1183 句      │  資訊                     │
│                                               │  ─────────────────────   │
│  00:00:03  【王經理】                          │  來源  部門會議.mp4       │
│  今天想跟大家聊一下第三季的進度與風險。         │  時長  1:15:21           │
│                                               │  語言  中文（繁體）       │
│  00:00:12  【SPEAKER_01】                      │  模型  mai-transcribe-2.5│
│  好的，我先報告目前的完成度。                   │  成本  $2.28             │
│                                               │  建立  Alice ・ 9/17     │
│  00:00:27  【王經理】                      ✎   │                          │
│  先從最關鍵的那條線開始講。                     │  語者（3）                │
│                                               │  ─────────────────────   │
│  ⋮                                            │  ● 王經理            ✎   │
│                                               │  ● SPEAKER_01        ✎   │
│                                               │  ● SPEAKER_02        ✎   │
└───────────────────────────────────────────────┴──────────────────────────┘
        flex-1 overflow-auto scrollbar-auto        w-[280px] shrink-0
```

**主欄 — 逐字稿列表**

每一句一個區塊，不用 `<Table>`（文字長度不一，表格會撐爛）：

```
[時間戳 text-xs text-text-secondary tabular-nums] [語者 chip]
[文字 text-sm，可就地編輯]
```

- **時間戳**唯讀、`tabular-nums`，`H:MM:SS` 格式。因為沒有播放器，它不可點擊 — 不要做成看起來可以跳轉的連結。
- **語者 chip**：小圓點 + 名稱，圓點顏色依 `speaker.seq` 取自固定調色盤。點擊開 `dropdown-menu`（§14 的 scaffold 清單內）切換語者，選單內含現有語者 + 「移除語者標註」。
- **文字就地編輯**：點擊 → 換成自動長高的 `<textarea>`（§8.3），`Esc` 取消、`⌘/Ctrl+Enter` 或失焦送出。已編輯過的句子（`edited_at != null`）在右側顯示一個 `Pencil` 圖示 `size-3 opacity-40`，hover 出 tooltip 標明編輯者與時間。
- **變更批次送出**：編輯後不逐句發請求。收集 dirty 的 segment，於下列任一時機呼叫 `POST /jobs/{id}/segments/bulk`（`API.md` §7.3）— 閒置 2 秒、累積達 20 筆、離開頁面、或使用者按 `⌘/Ctrl+S`。header 顯示「儲存中…／已儲存」的細微指示。送出失敗則保留本地變更並顯示重試 toast，**絕不靜默丟棄使用者打的字**。
- **虛擬捲動**：`total_segments` 超過 500 時啟用（一小時錄音約 900–1200 句，見 `DB.md` §9）。首次載入 `limit=500`，捲到底再取下一批。
- **稿內搜尋**：純前端過濾已載入的句子，命中處 `<mark>` 標示。跨批次的全稿搜尋不在 v1 範圍（`API.md` §13）。

**側欄 — 資訊與語者**

`w-[280px] shrink-0`，靠 `border-l border-0.5 border-border-button` 與主欄分隔。語者列的 `✎` 開一個小 popover 改名，送 `PATCH /jobs/{id}/speakers/{id}`；重名時後端回 `409`，就地顯示錯誤不關閉 popover。

**標題**可就地編輯（`✎`），送 `PATCH /jobs/{id}`。

**唯一的 gradient primary 是「匯出 Markdown」**；`⋯` 選單放重新命名、刪除等次要操作。

#### 5.5.2 進行中狀態

```
┌──────────────────────────────────────────────────────────────┐
│ ‹ 返回   九月部門會議          ●轉檔中          [取消工作]    │
├──────────────────────────────────────────────────────────────┤
│                                                              │
│                      [ 環形進度 62% ]                         │
│                                                              │
│                  正在辨識語者（diarizing）                    │
│                  已進行 4 分 12 秒                            │
│                                                              │
│              預估完成後花費 $2.28 ・ 剩餘 $35.24              │
│                                                              │
│    ─────────────────────────────────────────────────────     │
│    來源 部門會議.mp4 ・ 1:15:21 ・ 700 MB ・ Alice ・ 剛剛     │
└──────────────────────────────────────────────────────────────┘
```

- 進度用環形，中央放百分比。這是 §8.11 的 ring spinner 語彙的延伸 — 有明確百分比時畫成可讀的環，而不是無意義地一直轉。
- `progress_stage` 當成**不透明字串**顯示。前端有一張 stage → 中文的對照表，查不到就原樣顯示英文，**絕不因為未知 stage 而崩潰或卡住** — pipeline 由後端自行實作，隨時可能新增階段（`FEATURE.md` 不在範圍第 3 點）。
- 每 2 秒輪詢 `GET /jobs/{id}`（§8）。狀態轉 `succeeded` 的當下停止輪詢、改請求 transcript、畫面過渡到 5.5.1。
- 上傳中（`awaiting_upload`）走同一版型，進度改用 `upload.received_bytes / size_bytes`，說明文字為「上傳中」，動作鍵為「取消上傳」。

#### 5.5.3 失敗狀態

```
┌──────────────────────────────────────────────────────────────┐
│ ‹ 返回   週會 0910              ●失敗                         │
├──────────────────────────────────────────────────────────────┤
│   ⚠  轉檔失敗                                                 │
│      上游服務回應逾時（upstream_error）                        │
│      2026-09-17 15:42 ・ 第 2 次嘗試                          │
│                                                              │
│      [ 重新轉檔 ]   [ 刪除 ]                                  │
│      原始檔案將於 2026-09-18 15:42 後清除，逾期無法重試。       │
└──────────────────────────────────────────────────────────────┘
```

- 「重新轉檔」的顯示與否**完全取決於 `can_retry`**（`API.md` §6.2），前端不自行推導。
- `can_retry = false` 且 `media_available = false` 時，改顯示「原始檔案已清除，無法重試。請重新上傳。」+ 一顆導向 `/jobs/new` 的鍵。
- **OpenRouter key 相關的四個失敗碼各有專屬文案與行動**（`API.md` §6.2；原始訊息仍顯示在「詳細資訊」，因為 `403` 偶爾是別的原因）：

| `error.code` | 文案意思 | 行動 |
| --- | --- | --- |
| `openrouter_key_missing` | 尚未設定 OpenRouter key | 前往設定（`job-error-settings-link`） |
| `openrouter_key_invalid` | key 無效或已被撤銷 | 前往設定更換 |
| `insufficient_credits` | OpenRouter 帳戶餘額不足 | 到 OpenRouter 儲值（`job-error-openrouter-link`）＋ 重試鍵 |
| `key_limit_exceeded` | 這把 key 的額度上限已用完 | 到 OpenRouter 調高上限＋重試鍵 |

  修好 key 或儲值後按重試即可，媒體仍在保留期內不必重新上傳。
- `rejected_quota` 是 v2 遺留的狀態，AE 不再產生；舊資料遇到時走同一版型，只顯示狀態名稱。

`data-testid`：`job-detail` `job-progress` `job-error` `job-error-friendly` `job-error-detail` `job-error-settings-link` `job-error-openrouter-link` `job-retry` `transcript-list` `transcript-segment` `segment-text` `segment-speaker` `transcript-sidebar` `speaker-list` `speaker-item` `export-button`

### 5.6 使用者管理 `/admin/users`

同 §7.5 的標準列表頁，`<Table>`。

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  使用者           [🔍 搜尋…] [角色 ▾] [狀態 ▾]          [＋ 新增使用者]       │
├──────────────────────────────────────────────────────────────────────────────┤
│  帳號      顯示名稱      角色     狀態     OpenRouter key        最後登入  ⋯ │
├──────────────────────────────────────────────────────────────────────────────┤
│  richard   Richard Lee   管理者   啟用     ● 已設定               剛剛     ⋯ │
│  alice     Alice Chen    使用者   啟用     ● 已設定               昨天     ⋯ │
│  bob       Bob Wang      使用者   停用     ○ 未設定               9/02     ⋯ │
└──────────────────────────────────────────────────────────────────────────────┘
```

| 欄位 | 呈現 |
| --- | --- |
| 角色 | Badge（§8.8）— 管理者用 `default`，一般使用者用 `secondary` |
| 狀態 | StatusPill — 啟用=綠、停用=灰 |
| OpenRouter key | StatusPill — 已設定=綠、未設定=灰（`openrouter_key_configured`）。管理者看不到、也不能設定別人的 key。 |
| `⋯` | 編輯 / 重設密碼 / 停用（或啟用） |

**新增與編輯都走 Dialog（§8.6），不另開頁面** — 欄位少，Dialog 讓管理者保持在列表脈絡中。

```
┌─ 編輯使用者 ──────────────────────────┐
│  帳號        alice        （不可修改） │
│  顯示名稱    [Alice Chen            ]  │
│  Email       [alice@example.com     ]  │
│  角色        [使用者 ▾              ]  │
│  ☐ 停用此帳號                          │
│                      [取消] [ 儲存 ]   │
└────────────────────────────────────────┘
```

- **帳號建立後不可修改** — 它是登入識別碼，改了等於換人。
- 編輯與建立都沒有額度欄位。API 的 `GET /users?sort=` 接受 `created_at` / `username` / `job_count`（`API.md` §4.1）。
- 管理者對自己那列的「角色」與「停用」欄位禁用，並附 tooltip「無法變更自己的角色」，對應後端的 `409 cannot_demote_self`。最後一位管理者同理。
- 「重設密碼」走 `AlertDialog` 二次確認，成功後把新密碼顯示一次（可複製）並提示「此密碼只會顯示這一次」。對方下次登入會被強制改密碼。

`data-testid`：`users-list` `user-row` `user-create-button` `user-edit-dialog` `user-role-select` `user-active-toggle`

### 5.7 個人設定 `/settings`

套 §7.4 頁面容器，`max-w-2xl mx-auto`。用 Tabs（§8.9）分成三頁：**個人資料**、**密碼**、**OpenRouter key**。目前分頁記在 `?tab=profile|password|openrouter`，讓別頁（header 的 key 指示器、上傳頁的警示、失敗畫面）可以直接連到某個分頁。`?tab=dictionary`（v2 的舊連結）轉址到 `/dictionary`。

```
┌──────────────────────────────────────────────┐
│  個人設定                                     │
│  ┌──────────┬──────────┬────────────────┐     │
│  │ 個人資料  │  密碼     │ OpenRouter key │     │
│  └──────────┴──────────┴────────────────┘     │
│                                              │
│  帳號        alice        （不可修改）        │
│  顯示名稱    [Alice Chen             ]        │
│  Email       [                       ]        │
│                                 [ 儲存 ]      │
└──────────────────────────────────────────────┘
```

**用 Tabs 而不是把表單並排，是為了守住「每個畫面只有一顆 gradient primary」（§15）** — 各分頁的送出鍵並排就違規了。分頁籤讓同一時間只有一顆可見。

- **個人資料**：沒有額度區塊（額度系統已移除）。
- **密碼**：三欄位表單（目前 / 新 / 確認），成功後撤銷所有 session 並導向 `/login`。
- **OpenRouter key**（`openrouter-key-tab`）：
  - 已設定：遮罩後的 hint（`openrouter-key-hint`）、OpenRouter 上的 label、上限 / 剩餘 / 重置週期、已用（總計 / 今日 / 本週 / 本月），以及「更換」（`openrouter-key-replace`）與「移除」（`openrouter-key-remove`，需 AlertDialog 確認）。
  - 未設定：說明文字（到 openrouter.ai/keys 建立 key；建議在 OpenRouter 為這把 key 設上限）＋ 密碼型輸入框 ＋「儲存」（`openrouter-key-save`，此分頁的 primary）。
  - 儲存會先由後端向 OpenRouter 驗證。`invalid_openrouter_key` / `upstream_unavailable` 顯示在輸入框下方（`openrouter-key-error`），輸入框保留內容；成功後清空輸入框，永遠不會把完整 key 顯示回來。
  - 每位使用者（包含初始管理者）都要自己設定自己的 key。

`data-testid`：`settings-page` `settings-profile-tab` `settings-password-tab` `settings-openrouter-tab` `settings-submit` `openrouter-key-tab` `openrouter-key-current` `openrouter-key-hint` `openrouter-key-replace` `openrouter-key-remove` `openrouter-key-save` `openrouter-key-error` `openrouter-key-skeleton`

### 5.8 詞彙表 `/dictionary`

標籤式主頁加上穿梭式的成員編輯器。詞彙以**群組**組織，一個詞可以屬於多個群組；轉檔時在上傳頁選群組（§5.4）。

```
┌──────────────┬───────────────────────────────────────────────────────────────┐
│ 全部詞彙 (n)  │ [🔍 搜尋詞與說明…] [全部｜未分組｜群組 chips…]  [＋ 新增詞彙]   │
│ 未分組 (n)    ├───────────────────────────────────────────────────────────────┤
│ ───────────  │ ☐ ⋮⋮ 詞彙        說明（只給自己看，不會送給模型）  群組          │
│ 產品名稱 (12) │ ☐ ⋮⋮ KEYPO       自家產品                        [產品名稱]    │
│ 人名 (30) ⋯   │ ☐ ⋮⋮ 意藍        公司名                          [人名][產品…] │
│ ＋ 新群組     │                                                               │
└──────────────┴───────────────────────────────────────────────────────────────┘
```

- **左側欄**（`group-sidebar`）：`全部詞彙 (n)`（`scope-all`）、`未分組 (n)`（`scope-ungrouped`）、群組清單（名稱 + 詞數，`group-row`），最後是「＋ 新群組」（`group-create`）。群組列的 `⋯` 選單：**編輯成員**、改名、刪除（AlertDialog 確認，說明「詞不會被刪除」）。點群組 = 篩選右側。
- **右側表格**（`term-table`）：核取方塊、拖曳把手（`drag-handle`）、詞彙、說明、群組 chips。工具列有搜尋（比對詞與說明）與群組篩選 chips（全部 / 未分組 / 任選多個群組，取聯集）。詞與說明可就地編輯。
- **多選**：核取方塊、Shift+點選連續範圍、表頭全選（`select-all`，只作用於目前篩選結果）。選取後出現批次列（`selection-bar`）：`已選 N 個`、`加入群組 ▾`、`移出群組 ▾`、`刪除`（`selection-delete`）、`取消選取`。
- **拖放**（`@dnd-kit/core`）：拖一個已選取的列 = 拖整批；拖到左側任一群組 = 加入該群組；拖曳影像顯示「N 個詞」（`drag-overlay`），可放下的群組顯示虛線外框。拖放本身以手動驗證為主，鍵盤也可操作。
- **「＋ 新增詞彙」**（`dictionary-add`，此頁的 primary）：對話框內 textarea，一行一個詞，`詞彙 | 說明` 可順便帶說明；可選要加入的群組，**預設為目前正在看的群組**（看「全部 / 未分組」時預設不選）。結果以 toast 報告「新增 N 個、M 個已存在（已加入所選群組；原本沒有說明的已補上）」。
- **成員編輯器**（`members-dialog`，全螢幕對話框，由群組的「編輯成員」開啟）：左側詞彙池（篩選 + 搜尋，已在本群組的淡化並標示 ✓），右側本群組成員；兩側皆可多選，按 `加入 →`（`members-add`）/ `← 移出`（`members-remove`）或拖到另一側搬移。**每次搬移立即呼叫 API 存檔**，不另設「儲存」；對話框的 primary 是「完成」（`members-done`，關閉）。
- 首次載入渲染形狀相符的 skeleton（`dictionary-skeleton`）；樂觀更新，失敗時回滾並 toast。表格有「顯示更多」（`show-more`）分批渲染，數千詞仍順暢。

`data-testid`：`dictionary-page` `dictionary-skeleton` `group-sidebar` `group-row` `group-create` `group-name-dialog` `scope-all` `scope-ungrouped` `term-table` `term-row` `select-all` `selection-bar` `selection-delete` `drag-handle` `drag-overlay` `dictionary-add` `add-terms-dialog` `add-terms-input` `add-terms-submit` `members-dialog` `members-add` `members-remove` `members-done` `show-more`

---

## 6. 狀態對應表

**這張表是 `DB.md` §3 狀態機在前端的唯一投影。** 新增 status 時三份文件一起改。

| API `status` | 中文 | StatusPill（§8.8） | 列表頁進度條 | 結果頁版型 |
| --- | --- | --- | :---: | --- |
| `awaiting_upload` | 上傳中 | `running`（藍） | ✓ 前端上傳進度 | 5.5.2 |
| `queued` | 排隊中 | `pending`（黃） | ✗ | 5.5.2 |
| `processing` | 轉檔中 | `running`（藍） | ✓ `progress_pct` | 5.5.2 |
| `succeeded` | 已完成 | `done`（綠） | ✗ | 5.5.1 |
| `failed` | 失敗 | `failed`（紅） | ✗ | 5.5.3 |
| `canceled` | 已取消 | `unknown`（灰） | ✗ | 5.5.3 |
| `rejected_quota` | 額度不足（v2 遺留，不再產生） | `failed`（紅） | ✗ | 5.5.3 |

七個狀態（其中 `rejected_quota` 只剩舊資料）剛好落在 §8.8 既有的五種 pill 上，**不需要新增顏色**。

遇到未知的 `status` 字串時渲染 `unknown` 灰 pill 並原樣顯示字串，不崩潰。

---

## 7. 載入、空狀態與錯誤

照 §8.11，不自創模式。

| 情境 | 做法 |
| --- | --- |
| 列表頁首次載入 | Skeleton，形狀與真實表格一致。**不是 spinner、不是空白、不是空狀態圖**（§15） |
| 結果頁首次載入 | Skeleton：標頭 + 8 個句子區塊 + 側欄骨架 |
| 分頁或篩選切換 | 保留舊資料，在表格上疊 `absolute inset-0 z-10 bg-text-primary/30` + ring spinner。避免內容閃成空白。 |
| 按鈕觸發的動作 | `<Button loading>`，不蓋全頁遮罩 |
| 從未有資料 | 虛線卡 CTA（`border-dashed border-border-button rounded-md p-5 w-fit`） |
| 篩選後無結果 | 置中圖示 + `text-text-secondary text-sm` + 清除條件連結，**不放 CTA** |
| 短暫回饋（已儲存、已複製） | Toast，2500ms |
| 表單欄位錯誤 | 欄位下方 `text-xs text-state-error`，**不用 toast** |
| 整頁載入失敗 | 置中錯誤卡 + 「重新載入」 |
| 網路中斷 | header 下方掛一條 `bg-state-warning/10` 的細橫幅，恢復後自動消失 |

**Toast 只掛一個 `<Toaster position="top-right" expand richColors closeButton />` 在根節點**，並包一層 `message.success/error/warning/info` helper 固定 `{ duration: 2500 }`（§8.11）。呼叫端不傳選項，位置只有一個 — §8.11 特別警告平台自己在這點上有不一致，不要跟著複製。

錯誤訊息一律讀後端回的 `error.message`（已是繁體中文，`API.md` §3）；前端只在需要改寫語氣或加上行動指引時才覆寫，並以 `error.code` 分支。

---

## 8. 輪詢

實作集中在 `lib/polling.ts`，對應 `API.md` §10。

```ts
// 列表頁
useQuery({
  queryKey: ['jobs-status', activeIds],
  queryFn: () => api.jobs.status(activeIds),
  enabled: activeIds.length > 0,      // 沒有未完成的 job 就完全不發請求
  refetchInterval: 3000,
  refetchIntervalInBackground: false, // 分頁籤隱藏時暫停
});
```

| 規則 | 說明 |
| --- | --- |
| 只輪詢未完成的 | 從當前可見列中挑出 `status ∈ {awaiting_upload, queued, processing}` 的 id，一次批次查詢。全部完成則 `enabled: false`，請求歸零。 |
| 分頁籤隱藏時暫停 | `refetchIntervalInBackground: false`；恢復可見時 `refetchOnWindowFocus` 立刻補查一次。 |
| 退避 | 連續失敗時間隔加倍至上限 30 秒，成功一次即歸位。 |
| `updated_at` 沒變就不重繪 | 比對後才寫入 query cache，避免每 3 秒重繪整張表。 |
| 結果頁 | 改用 2 秒間隔的 `GET /jobs/{id}`；`status` 進終態即停止，並 invalidate transcript 的 query。 |
| 上傳進度 | **不輪詢**，來自 `XMLHttpRequest.upload.onprogress`。 |

輪詢在完成時必須真的停下來。一個開了整天沒關的列表分頁，若對已完成的 job 持續每 3 秒發請求，一天就是兩萬多次無意義的查詢。

---

## 9. 響應式

主要使用情境是桌面。斷點名稱沿用 §4 的 `tailwind.config.js`，不自訂。

| 寬度 | 行為 |
| --- | --- |
| `2xl` 以上 | 完整版型 |
| `lg`–`xl` | 結果頁側欄縮到 `w-[240px]` |
| `md` | 結果頁側欄收成頂部可折疊區塊，逐字稿佔滿寬度；列表隱藏「語者」與「成本」欄 |
| `sm` 以下 | header nav pill 收進漢堡選單；列表改為卡片式（每張卡：標題 + 狀態 pill + 時長 + 時間）；上傳與結果頁單欄 |

**表格的欄位收合順序是刻意的** —「標題」與「狀態」在任何寬度都不隱藏，因為它們是這個產品唯一真正重要的兩件事：這是什麼，以及它好了沒。

---

## 10. 語言

照 §12：

- **繁體中文為主要語言、English 為 fallback。** `fallbackLng: 'en'`。
- 本專案 v1 出 `zh-TW` 與 `en` 兩個語系。§12 明講「若只出一個語言，出繁體中文」；出兩個時，**新增 key 必須同時補齊兩邊**，因為缺 key 會在中文畫面裡渲染出一句英文，而且沒有任何建置步驟會擋下來。
- 英文文案用 **Sentence case**（`Reference answer`，不是 `Reference Answer`），專有名詞保留原大小寫。
- 語言切換時一併切換日期函式庫的 locale，並設定 `document.documentElement.lang`。
- 語言選單顯示各語言的自稱：`中文` / `English`。

**術語表**（三份文件與 UI 必須一致）：

| 英文 | 繁體中文 | 備註 |
| --- | --- | --- |
| transcription job | 轉檔工作 | 不譯成「任務」或「作業」 |
| transcript | 逐字稿 | 不譯成「文字稿」或「轉錄」 |
| segment | 句 / 句子 | UI 不出現「片段」 |
| speaker | 語者 | 不譯成「說話者」 |
| OpenRouter key | OpenRouter key | 不譯成「金鑰」或「API 金鑰」 |
| dictionary group | 詞彙群組 | 簡稱「群組」 |
| upload | 上傳 | |
| admin | 管理者 | 不譯成「管理員」 |

若日後拿到平台的 `zh-traditional` 術語慣例檔（DESIGN-SYSTEM 附錄 A），以該檔為準並回頭修正本表。

---

## 11. 檢測點

照 §13，`data-testid` 一律 kebab-case、以功能為前綴。前文各節已逐一列出，彙整如下：

```
shell     : version-indicator  logo-edition  key-status  language-picker  user-menu
            nav-jobs  nav-dictionary  nav-users
auth      : auth-form  auth-username  auth-password  auth-submit  auth-error
jobs      : jobs-list  jobs-filter-bar  jobs-search  jobs-status-filter
            jobs-new-button  job-row  job-status-pill  jobs-pagination
upload    : upload-page  upload-dropzone  upload-queue  upload-queue-item
            upload-progress  upload-language  upload-clean  upload-groups  group-none
            upload-phrase-count  upload-key-banner  upload-limit-warning
            upload-submit  upload-estimate
transcript: job-detail  job-progress  job-error  job-retry  transcript-list
            transcript-segment  segment-text  segment-speaker
            transcript-sidebar  speaker-list  speaker-item  export-button
users     : users-list  user-row  user-create-button  user-edit-dialog
            user-role-select  user-active-toggle
settings  : settings-page  settings-profile-tab  settings-password-tab
            settings-openrouter-tab  settings-submit  openrouter-key-tab
            openrouter-key-hint  openrouter-key-save  openrouter-key-error
dictionary: dictionary-page  group-sidebar  group-row  term-table  term-row
            selection-bar  dictionary-add  add-terms-dialog  members-dialog
```

其餘無障礙要求：使用中的導覽項掛 `aria-current="page"`；純圖示控制項掛 `aria-label`；純圖示導覽連結內放 `sr-only` 文字。

---

## 12. 實作前自我檢查

沿用 §14 的清單，加上本專案特有的幾條：

**視覺（§14）**

- [ ] 內文 14px；次要文字 `#75787A`
- [ ] 所有邊框都是 `border-0.5` 的 `border-border-button` — 沒有任何 `border-gray-200`
- [ ] 按鈕、輸入框、select 觸發器同為 32px 高、同一圓角
- [ ] **每個畫面恰好一顆 gradient primary**（登入=登入、列表=新增轉檔、上傳=開始轉檔、結果=匯出、使用者=新增使用者、設定=各分頁的儲存、詞彙表=新增詞彙）
- [ ] Focus ring 只在 Tab 時出現，滑鼠點擊不出現
- [ ] 狀態是帶前導圓點的色票 pill，且表格內固定 `w-[75px]`
- [ ] 列表首次載入是形狀相符的 skeleton
- [ ] 每個內部捲動區都有 `.scrollbar-auto`
- [ ] 沒有深色模式切換
- [ ] 除 §8.8 的狀態色票外，沒有 token 以外的顏色字面值
- [ ] Inter 真的載入了（檢查 computed `font-family`）

**本專案特有**

- [ ] 結果頁**沒有**播放器、時間戳**不可點擊**（媒體預覽不在範圍）
- [ ] 列表頁只有自己的逐字稿，沒有擁有者欄或篩選
- [ ] 上傳頁沒選詞彙群組（或「不使用詞彙表」）時「開始轉檔」停用，沒設 OpenRouter key 時也停用
- [ ] 預估金額只是提示，不擋送出
- [ ] 上傳頁在送出鍵上方有「原始檔不保留」的警語
- [ ] 所有 job 都完成時，輪詢請求數歸零
- [ ] 逐字稿編輯的變更在離開頁面前一定送出，不靜默丟棄
- [ ] `progress_stage` 遇到未知字串時原樣顯示，不崩潰
- [ ] 管理者無法在 UI 上把自己降級或停用
- [ ] `must_change_password` 為真時，除改密碼頁外全部擋下
