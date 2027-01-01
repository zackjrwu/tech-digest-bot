# 監控指南

## 目的

Bot 跑在 Railway 上無人看管，這份文件告訴你**每週 / 每月需要瞄哪幾個數字**才能第一時間發現問題。資料全部來自 PostgreSQL 的 `logs` table，透過三個預先建好的 view 在 NocoDB 呈現。

View 的 DDL 放在 `drizzle/0003_monitoring_views.sql`，由 migration 自動建立，不用手動維護。

## 怎麼打開監控看板

1. 打開你的 NocoDB（連 Railway DB 那個 base）
2. 左邊欄找 `v_source_health`、`v_unknown_urls_7d`、`v_error_categories_30d`
3. 點進去就是即時資料

### 新加的 view 沒出現？要做 Meta Sync

NocoDB 不會主動偵測 DB 端新增的 view/table，要手動觸發：

1. 左邊欄 Base 的 `⋯` → **「編輯資料源」**
2. 切到 **「元同步」（Sync Metadata）** tab
3. 列表會顯示 `New view` / `New table` / `New column`
4. 按左上角 **「立即同步」**

## 三個 View 各自的角色

三張表不是重複資料，是**三個不同視角**，互補而非替代：

| View                     | 回答的問題                        | 看到異常動哪裡                   |
| ------------------------ | --------------------------------- | -------------------------------- |
| `v_source_health`        | 哪些**網站**翻譯失敗率太高？      | `src/blockedDomains.js` 加黑名單 |
| `v_unknown_urls_7d`      | **summarizer 解析器**是不是壞了？ | `src/summarizer.js` 檢查 regex   |
| `v_error_categories_30d` | 我自己 **code** 有什麼 bug？      | 依 fail_step 修對應模組          |

---

### 1. `v_source_health`（每週看）

30 天內每個來源 hostname 的成功／失敗統計。

**欄位**：

- `source` — 網站 hostname（如 `theverge.com`）
- `failed` / `success` / `total` — 三個 30 天內的累計
- `fail_rate_pct` — 失敗率百分比

**健康範圍**：整體失敗率 < 15%，單一 source 失敗率 < 50%

**看到什麼要行動**：

- `fail_rate_pct > 50%` 且 `total >= 3` → 把 `source` 加到 `src/blockedDomains.js` 的 `BLOCKED_DOMAINS` 陣列
- 某 source 從原本健康突然 100% → 可能是網站改版，去看 `error_message` 樣態再決定

---

### 2. `v_unknown_urls_7d`（每週看，正常應為空）

7 天內 `source = 'unknown'` 的失敗紀錄。`source` 會是 `unknown` 代表 `article.url` 無法 parse 成合法 URL —— 正常情況下 digest 選出的文章**一定**有合法 URL，所以這張表長出東西就是**警報**。

**健康範圍**：**0 筆**

**看到資料怎麼查**：

1. 記下 `created_at` 時間
2. 去 Railway Dashboard → Deployments → Logs
3. 搜尋字串 `digest 解析異常`，找到對應時間的 log 會有 `parsedCount` 和 `missingUrls`
4. 同一時段的 digest 原始輸出也在 log 裡，可以用來判斷：
    - Claude 的輸出格式有變動 → 調 `src/summarizer.js` 的 `articleBlockPattern` regex
    - Claude 在特定情境下會漏寫 `[原文](URL)` → 加強 prompt 要求格式
5. 修完後觀察一週，這張表應該回歸 0 筆

---

### 3. `v_error_categories_30d`（每月看）

把 30 天內所有 `status = 'failed'` 的紀錄按 `fail_step` + 錯誤類別（`error_message` 冒號前的字串）分組計數。用來**找系統性 bug**，不是看網站問題。

**欄位**：

- `fail_step` — `fetch` / `translate` / `notion` / `digest` / `unknown`
- `err_category` — 錯誤訊息冒號前的類別（如「擷取文章失敗」、「body failed validation」）
- `n` — 該組合 30 天內的出現次數

**健康範圍**：最多的那組 `n < 10`

**看到什麼要行動**：

- 同一組 `(fail_step, err_category)` 出現 ≥ 10 次 → 通常是程式邏輯問題
    - `fail_step = notion` 且訊息像 `body failed validation` / `Cannot create property` → 檢查 `src/notion.js` 的 markdown-to-block 轉換
    - `fail_step = fetch` 且訊息是新的類別 → 可能是 `src/articleFetcher.js` 缺了某種錯誤處理
    - `fail_step = translate` 且訊息是 `529 overload` 之類 → Claude API 問題，觀察即可

## 自動化健康檢查

`src/healthCheck.js` 每週日 09:00（台灣時間）自動執行，不需要人工觸發：

1. 查詢三個監控 views
2. 發現異常時自動在 GitHub 建立 **Source Health Alert** issue（需設定 `GITHUB_TOKEN` + `GITHUB_REPO`）

未設定 `GITHUB_TOKEN` 時只記錄 warning log，不開 Issue，不影響 bot 正常運行。

## 巡檢節奏建議

| 頻率   | 做什麼                                                                |
| ------ | --------------------------------------------------------------------- |
| 每週日 | 自動健康檢查（`healthCheck.js`），有問題自動開 Issue                  |
| 每月初 | 看 `v_error_categories_30d` 排名前 5 的組合，有 `n >= 10` 的挑出來修  |
| 隨時   | 加黑名單或改 code 後，把變動寫回 CHANGELOG（如果有）或 commit message |

## 擴充或修改 view

三個 view 目前已覆蓋主要監控需求。未來若要新增（例如「每日翻譯 token 消耗趨勢」）：

1. 編輯 `drizzle/0003_monitoring_views.sql`（或新建 `0004_xxx.sql`）
2. 用 `DROP VIEW IF EXISTS` + `CREATE VIEW` 的 pattern 確保 migration 可重複執行
3. `npm run db:migrate` 套用
4. 去 NocoDB 做一次 **Meta Sync**
