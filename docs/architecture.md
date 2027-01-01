# 架構與程式邏輯

## 系統流程圖

```
index.js（入口，精簡 6 行）
    │
    ▼
src/startup.js
    │
    ├─ prepare()           → 驗證環境變數 + 清理過期 URL
    ├─ startServer()       → HTTP server（Railway keep-alive）
    ├─ handleManualDigest()→ 支援 --now morning/evening 手動觸發
    ├─ startServices()     → 啟動 cron 排程 + Telegram polling
    ├─ notifyDeploy()      → 發送部署成功通知
    └─ registerShutdown()  → SIGTERM graceful shutdown
```

## Digest 流程（定時推播）

每天 08:00 / 20:00 由 cron 觸發，或使用者手動 `/digest`（每小時最多 3 次）：

```
scheduler.js (cron 觸發)
    │
    ▼
digest.js — runDigest(session)
    │
    ├─ 1. sources/index.js ── fetchAllSources()
    │     並行抓取 10 個來源（RSS + Hacker News API + GitHub Trending）
    │     用 Promise.allSettled 容錯，單一來源失敗不影響其他
    │     去重（相同 URL 只保留一篇）
    │     ▼
    │     回傳最多 79 篇文章 [{ source, title, url, summary }]
    │
    ├─ 2. db/index.js ── filterSentUrls()
    │     查 PostgreSQL sent_urls 表，過濾 7 天內已發送的文章
    │     ▼
    │     回傳未發送的文章
    │
    ├─ 3. embedding.js ── embedArticles()
    │     呼叫 OpenAI text-embedding-3-small 批量產生向量
    │     回傳 { embeddings, totalTokens }
    │     ▼
    │     deduplicator.js ── findClusterDuplicates() + findHistoryDuplicates()
    │     叢集內比對（同天不同媒體）+ 跨日歷史比對（7 天 sent_urls）
    │     閾值：CLUSTER_THRESHOLD=0.77、HISTORY_THRESHOLD=0.78
    │     過濾重複，並將配對寫入 dedup_observations
    │     ▼
    │     logEvent(event='embedding') — 記錄 OpenAI token 用量
    │
    ├─ 4. scorer.js ── scoreArticles() + filterByQuality()
    │     用 Claude Haiku 對候選文章批量評分（每批 20 篇，1-10 分）
    │     過濾 score < 6 的文章；若過濾後 < 15 篇則退回全部，避免策展斷貨
    │     預估月成本 ≈ $0.06（Haiku 5.5 輸入端，不含輸出與思考）
    │     ▼
    │     回傳含 qualityScore 的文章陣列
    │
    ├─ 5. summarizer.js ── selectAndSummarize()
    │     過濾 blockedDomains.js 中的不支援網站（如 CNN）
    │     將所有文章丟給 Claude Sonnet，指定分類配額：
    │       🛠️ 前端／開發 ×3
    │       📱 科技新知 ×4
    │       🔬 深度技術 ×3
    │     Sonnet 過載時透過 claudeClient.js 自動降級 Haiku
    │     Claude 回傳 Markdown 格式摘要
    │     解析回覆，建立 編號→文章 對應表（存在記憶體）
    │     ▼
    │     回傳 { text, inputTokens, outputTokens }
    │
    ├─ 6. telegram/broadcast.js ── broadcastDigest()
    │     加上 header（☀️早安 / 🌙晚間）+ footer
    │     發送到 Telegram
    │
    ├─ 7. db/index.js ── markUrlsAsSent()
    │     將選出的 10 篇 URL（含 embedding）寫入 sent_urls，避免重複推送
    │
    └─ 8. db/index.js ── logEvent()
          每篇文章寫一筆 digest_sent（含 title / url / source / articleNum），
          再寫一筆 digest_summary 紀錄整批 articleCount 與 token 用量
```

## 文章翻譯流程（使用者觸發）

使用者在 Telegram 輸入編號（如 `1 3 7`）：

```
telegram/polling.js
    │ routeMessage() → parseArticleNumbers()
    ▼
telegram/articles.js — handleArticleRequest(chatId, [1, 3, 7])
    │
    ├─ 驗證編號是否有效、是否已儲存過
    │
    ├─ rateLimit.js ── checkTranslateLimit()
    │   每小時最多翻譯 20 篇（僅成功計入，失敗可重試）
    │   超限 → 回傳剩餘額度提示，中止處理
    │
    ├─ 判斷翻譯模式
    │
    ├── Realtime 模式（或單篇）─────────────────────────┐
    │   逐篇處理：                                       │
    │   1. articleFetcher.js ── fetchArticleContent()    │
    │      用 axios 抓 HTML → JSDOM + Readability 擷取   │
    │   2. articleFetcher.js ── translateRealtime()      │
    │      Claude 即時翻譯成繁體中文                       │
    │   3. notion.js ── saveToNotion()                   │
    │      建立 Notion 頁面（Markdown → Notion Block）    │
    │   4. 發送結果通知到 Telegram                        │
    │                                                    │
    ├── Batch 模式（多篇）──────────────────────────────┐│
    │   1. 並行抓取所有文章全文（Promise.allSettled）     ││
    │   2. 一個 Anthropic Batch 送出所有翻譯              ││
    │      - 輪詢等待完成（每 5 秒檢查一次）              ││
    │      - 每 5 分鐘通知使用者進度                      ││
    │      - 超過 15 分鐘自動取消並通知使用者             ││
    │   3. 逐篇建立 Notion 頁面並通知                    ││
    │                                                    ││
    └────────────────────────────────────────────────────┘│
         │                                                │
         └────────────────────────────────────────────────┘
              │
              ▼
         每篇都寫入 logs（translate_done 事件）
         記錄：模式、耗時、token、成功/失敗原因
```

## Telegram Long Polling 機制

```
startPolling()
    │
    ▼
poll(failCount=0) ◄──────────────────────────────┐
    │                                             │
    ├─ GET /getUpdates (timeout: 30s)             │
    │                                             │
    ├─ 30 秒內有訊息 → Telegram 立刻回傳          │
    │   ├─ 驗證 chat_id                           │
    │   ├─ routeMessage() → switch 分派指令        │
    │   └─ setTimeout(500ms) ─────────────────────┤
    │                                             │
    ├─ 30 秒無訊息 → 空結果                       │
    │   └─ setTimeout(500ms) ─────────────────────┤
    │                                             │
    └─ 錯誤                                       │
        ├─ ECONNABORTED（正常 timeout）            │
        │  └─ setTimeout(500ms) ──────────────────┤
        └─ 其他錯誤                                │
           └─ exponential backoff (最多 16s) ──────┘

※ 使用 setTimeout 而非遞歸，call stack 永遠只有一層
```

## Claude API 呼叫機制

所有對 Claude 的呼叫統一透過 `claudeClient.js`：

```
claudeClient.js — createWithFallback(params)
    │
    ├─ 嘗試 PRIMARY_MODEL（claude-sonnet-5-6）
    │
    ├─ 成功 → 回傳 { response, fallback: false }
    │
    └─ 失敗且 status === 529（overloaded_error）
        └─ 改用 FALLBACK_MODEL（claude-haiku-5-5）
            └─ 回傳 { response, fallback: true }
```

- Batch 翻譯直接使用 `client.messages.batches`，不透過 fallback（Batch API 不支援即時降級）
- `maxRetries: 5` 由 Anthropic SDK 自動處理連線層重試

## Notion 儲存流程

````
notion.js — saveToNotion()
    │
    ├─ ensureDbSchema()
    │   首次執行時自動建立「分類」和「儲存日期」欄位
    │
    ├─ splitToBlocks(translatedContent)
    │   Markdown → Notion Block 轉換，支援：
    │   - # ## ### 標題
    │   - **粗體**、*斜體*、`程式碼`、[連結](url)
    │   - 無序/有序列表
    │   - ``` 程式碼區塊
    │   - | 表格 |
    │   - --- 分隔線
    │   每個 rich_text 不超過 2000 字元（Notion 限制）
    │
    ├─ 建立頁面（前 100 個 block）
    │   properties: 標題、分類（select）、儲存日期
    │   header: 原文連結 callout + 來源 callout
    │
    └─ 分批 append 剩餘 block（每次最多 100 個）
````

## 資料庫 Migration

Schema 變更透過 Drizzle Kit migration 管理，檔案存放在 `drizzle/` 目錄：

```
1. 修改 src/db/schema.js
2. npm run db:generate     → 產生 SQL migration 檔案至 drizzle/
3. 將 migration 檔案納入 git commit
4. npm run db:migrate      → 在目標 DB 執行 migration
```

- 不要使用 `npm run db:push`：它會跳過 migration 紀錄，並刪除不在 schema 裡的 views
- 正式部署建議使用 `npm run db:migrate`，確保變更可追蹤、可回溯

## 資料庫 Schema

```
sent_urls
├── url         TEXT PRIMARY KEY    # 文章原始連結
├── created_at  TIMESTAMPTZ         # 寫入時間（7 天後自動清理）
└── embedding   vector(1536)        # OpenAI text-embedding-3-small 向量（語意去重用）

logs
├── id             SERIAL PRIMARY KEY
├── created_at     TIMESTAMPTZ
├── event          TEXT              # digest_sent | digest_summary | translate_request | translate_done | embedding | error
├── session        TEXT              # morning | evening | manual
├── session_id     TEXT              # 同一次觸發共用的 UUID
├── article_num    INTEGER
├── title          TEXT
├── url            TEXT
├── source         TEXT              # 網站 hostname
├── translate_mode TEXT              # realtime | batch
├── duration_sec   NUMERIC
├── status         TEXT              # success | partial | failed
├── fail_step      TEXT              # fetch | translate | notion | digest
├── error_message  TEXT
├── article_count  INTEGER
├── notion_page_id TEXT
├── input_tokens   INTEGER           # Claude / OpenAI 輸入 token
└── output_tokens  INTEGER           # Claude 輸出 token

dedup_observations                   # 語意去重觀察資料（Phase 1 累積，供閾值決策）
├── id             SERIAL PRIMARY KEY
├── created_at     TIMESTAMPTZ
├── session_id     TEXT
├── type           TEXT              # cluster | history
├── similarity     NUMERIC(5,4)
├── kept_title     TEXT
├── kept_url       TEXT
├── kept_source    TEXT
├── dropped_title  TEXT
├── dropped_url    TEXT
└── dropped_source TEXT
```

**監控 Views**（定義於 `drizzle/0003_monitoring_views.sql`）：

| View                     | 查詢窗口 | 用途                                      |
| ------------------------ | -------- | ----------------------------------------- |
| `v_source_health`        | 30 天    | 各 source 翻譯失敗率，>50% 加黑名單       |
| `v_unknown_urls_7d`      | 7 天     | unknown source 錯誤，有資料代表解析器壞了 |
| `v_error_categories_30d` | 30 天    | 錯誤類型分佈，同類 >10 次代表有 code bug  |

## Logging

使用 [pino](https://github.com/pinojs/pino) 結構化 logger（`src/logger.js`）：

- **JSON 輸出**：每筆 log 都是 JSON，方便 Railway Log Viewer 搜尋與過濾
- **Log Level 控制**：透過 `LOG_LEVEL` 環境變數設定（`trace` / `debug` / `info` / `warn` / `error` / `fatal`）
- **敏感資訊遮蔽**：apiKey、token、password 等欄位自動替換為 `[REDACTED]`
- **結構化資料**：每筆 log 可附帶 context 物件（如 `{ session, sessionId }`），便於追蹤

```javascript
// 範例
logger.info({ session: 'morning', sessionId: 'abc-123' }, '開始執行摘要任務');
// → {"level":"info","time":1711699200000,"session":"morning","sessionId":"abc-123","msg":"開始執行摘要任務"}
```

## 容錯設計

| 情境                       | 處理方式                                                               |
| -------------------------- | ---------------------------------------------------------------------- |
| 單一文章來源抓取失敗       | `Promise.allSettled` 跳過，不影響其他來源                              |
| URL 指向內部網路（SSRF）   | `safeUrl.js` 檢查原始網址、每次轉址與 DNS 解析後的位址，阻擋後拋出錯誤 |
| 文章全文擷取失敗           | 不存 Notion，回傳原文連結並提示使用者稍後重試                          |
| 翻譯失敗                   | 同上，不存 Notion，回傳原文連結並提示重試                              |
| Claude Sonnet 過載（529）  | `claudeClient.js` 自動降級 Haiku，完成後繼續                           |
| API 錯誤回傳使用者         | `errorMap.js` 將錯誤碼轉為友善繁中訊息                                 |
| Telegram Markdown 發送失敗 | 自動降級為純文字重發                                                   |
| Batch 結果取得失敗         | 最多重試 3 次                                                          |
| Batch 等待超過 15 分鐘     | 自動取消並通知使用者                                                   |
| Polling 連線錯誤           | Exponential backoff（最多 16 秒）                                      |
| Digest 排程失敗            | 寫入 error log + Telegram 通知使用者                                   |
| `/digest` 頻繁觸發         | `rateLimit.js` 每小時最多 3 次，超限提示用 `/list` 查看現有清單        |
| 翻譯請求過多               | 每小時最多 20 篇，僅成功計入（失敗不扣額度，可重試）                   |

## CI Pipeline

`.github/workflows/ci.yml` — 每次 push to main 或 PR 建立時觸發：

```
GitHub Actions
    │
    ├── ESLint          npm run lint              程式碼品質
    ├── Prettier        npm run format:check      格式一致性
    ├── Tests           npm test                  單元測試
    └── Security Audit  npm audit --audit-level=high  依賴漏洞掃描
```

4 個 job 獨立並行執行，任一失敗即阻擋 merge。

## 未來可擴充方向

| 方向                     | 說明                                                                                                                      | 影響範圍                                      |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| **多儲存目標**           | 目前只存 Notion，未來可擴充 Google Docs、Obsidian 等。建議將 `notion.js` 搬進 `src/storage/` 目錄，新增統一介面依設定分派 | `notion.js` → `storage/`                      |
| **更多文章來源**         | 在 `sources/index.js` 新增 fetcher 並加入 `fetchAllSources` 陣列即可，不影響下游                                          | `sources/index.js`                            |
| **新增 Telegram 指令**   | 在 `commands.js` 加 handler，在 `polling.js` 的 switch 加一個 case                                                        | `telegram/commands.js` + `polling.js`         |
| **多使用者支援**         | 目前用單一 `TELEGRAM_CHAT_ID` 驗證，需改為 DB 管理授權使用者清單                                                          | `polling.js` + `digest.js` + `db/`            |
| **Webhook 取代 Polling** | 流量大時可改用 Telegram Webhook，需公開 HTTPS endpoint                                                                    | `telegram/polling.js` → `telegram/webhook.js` |
| **翻譯模型切換**         | `claudeClient.js` 已實作過載自動降級 Haiku；若需指定模型可改為環境變數控制                                                | `claudeClient.js`                             |
| **語意去重 Phase 3**     | 依分類調整閾值、pgvector HNSW 索引（資料量 >500 筆時）、跨語言版本語系偏好                                                | `src/deduplicator.js`                         |
