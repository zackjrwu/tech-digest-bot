# Tech Bot

[English](README.md)

每日科技新知 Telegram Bot。自動從 10 個科技媒體抓取文章，透過 Claude AI 策展成每日摘要推播，並支援一鍵翻譯全文儲存至 Notion。

## 功能特點

- **每日兩次自動推播**：早上 8:00 & 晚上 8:00（台灣時間）
- **Claude AI 策展**：從最多 79 篇文章中精選 10 篇，分三大分類
    - 🛠️ 前端／開發（3 則）
    - 📱 科技新知／3C／產品（4 則）
    - 🔬 深度技術／AI／趨勢（3 則）
- **語意去重**：OpenAI embedding 偵測同事件跨媒體重複報導，自動過濾
- **全文翻譯**：回覆編號即可翻譯並儲存至 Notion
- **兩種翻譯模式**：Realtime（即時）或 Batch（半價，非同步）
- **API 花費追蹤**：依模式分別計算 Claude 與 OpenAI token 成本
- **每週自動健康檢查**：每週日 09:00 查詢監控 views，有異常自動開 GitHub Issue
- **部署通知**：每次部署自動傳送 Telegram 通知
- **自動降級**：Sonnet 過載時自動切換 Haiku，不中斷服務
- **不支援網站自動跳過**：CNN 等無法擷取的網站在策展時自動排除
- **速率限制**：`/digest` 每小時最多 3 次、翻譯每小時最多 20 篇，防止 API 額度意外耗盡

## 文章來源

| 分類       | 來源                                                    |
| ---------- | ------------------------------------------------------- |
| 前端／開發 | Hacker News、Dev.to、Smashing Magazine、GitHub Trending |
| 科技新知   | The Verge、Engadget、9to5Google、9to5Mac、TechCrunch    |
| 深度技術   | MIT Technology Review、Hacker News                      |

## Telegram 指令

| 指令             | 說明                                          |
| ---------------- | --------------------------------------------- |
| `1`～`10`        | 翻譯文章並儲存至 Notion（可多篇：`1 3 7`）    |
| `/digest`        | 立即觸發一輪新的科技摘要                      |
| `/list`          | 重新顯示目前 10 篇文章清單                    |
| `/mode`          | 查看目前翻譯模式                              |
| `/mode batch`    | 切換為 Batch 模式（半價，需等幾分鐘）         |
| `/mode realtime` | 切換為 Realtime 模式（即時翻譯）              |
| `/cost`          | 查看 API 花費統計（Claude + OpenAI 分開顯示） |
| `/help`          | 顯示指令說明                                  |

## 專案結構

```
index.js                    # 入口（精簡 6 行，呼叫 startup.js）
src/
├── startup.js              # 啟動流程（env 驗證、server、排程、shutdown）
├── config.js               # 環境變數集中管理與驗證
├── logger.js               # 結構化 logger（pino，JSON 輸出、敏感資訊遮蔽）
├── digest.js               # Digest 核心邏輯（抓取→去重→評分→策展→推播→記錄）
├── scheduler.js            # Cron 排程（08:00 & 20:00 digest、週日健康檢查）
├── scorer.js               # 文章品質評分（Haiku 批量打 1-10 分，過濾低品質）
├── summarizer.js           # Claude AI 文章策展 & 摘要
├── articleFetcher.js       # 文章全文擷取 & Claude 翻譯（Realtime/Batch）
├── claudeClient.js         # Anthropic client（Sonnet 過載自動降級 Haiku）
├── embedding.js            # OpenAI text-embedding-3-small 封裝（語意去重用）
├── deduplicator.js         # 語意去重邏輯（叢集內 + 跨日歷史比對）
├── healthCheck.js          # 每週健康檢查（查 DB views + 開 GitHub Issue）
├── errorMap.js             # API 錯誤碼對應友善中文訊息
├── safeUrl.js              # 抓取網址的安全檢查（SSRF 防護）
├── blockedDomains.js       # 策展時跳過的不支援網站名單
├── notion.js               # Notion 頁面建立（Markdown → Block 轉換）
├── sources/
│   └── index.js            # 10 個文章來源（RSS/API）
├── db/
│   ├── schema.js           # Drizzle ORM schema（sent_urls + logs + dedup_observations）
│   └── index.js            # DB 操作 & API 花費查詢
drizzle/                    # Migration 檔案（drizzle-kit generate 產出）
└── telegram/
    ├── index.js            # 公開 API re-export
    ├── api.js              # Telegram API 底層通訊
    ├── broadcast.js        # 摘要推播
    ├── commands.js         # 指令處理（/help, /list, /mode, /cost, /digest）
    ├── articles.js         # 文章翻譯處理（single/batch/notify）
    ├── rateLimit.js        # 速率限制（/digest 3次/hr、翻譯 20篇/hr）
    └── polling.js          # Long polling & 訊息路由
tests/                      # Vitest 單元測試（npm test）
```

## 環境變數

| 變數                 | 必填 | 說明                                                                              |
| -------------------- | ---- | --------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN` | ✅   | Telegram Bot Token                                                                |
| `TELEGRAM_CHAT_ID`   | ✅   | 授權的 Telegram Chat ID                                                           |
| `ANTHROPIC_API_KEY`  | ✅   | Anthropic API 金鑰                                                                |
| `DATABASE_URL`       | ✅   | PostgreSQL 連線字串                                                               |
| `NOTION_API_KEY`     | ⬜   | Notion Integration Token                                                          |
| `NOTION_DATABASE_ID` | ⬜   | Notion Database ID                                                                |
| `OPENAI_API_KEY`     | ⬜   | OpenAI API 金鑰（語意去重用，未設定則跳過）                                       |
| `GITHUB_TOKEN`       | ⬜   | GitHub PAT（週健康檢查開 Issue 用，需 repo 權限）                                 |
| `GITHUB_REPO`        | ⬜   | GitHub 倉庫名稱，格式 `owner/repo`                                                |
| `TRANSLATE_MODE`     | ⬜   | 啟動時的翻譯模式：`realtime`（預設）或 `batch`；用 `/mode` 切換的設定重啟後會還原 |
| `LOG_LEVEL`          | ⬜   | Log level（預設 `info`）                                                          |

## 取得必要金鑰

**Telegram Bot Token**

1. 在 Telegram 搜尋 `@BotFather`
2. 輸入 `/newbot` 並依指示建立 Bot
3. 複製取得的 Token

**Telegram Chat ID**

1. 對 Bot 傳送任意訊息
2. 開啟 `https://api.telegram.org/bot<TOKEN>/getUpdates`
3. 取得 `message.chat.id`

請在啟動 Bot 之前完成這一步。Bot 只回應這個聊天室，其他人的訊息一律忽略。

**Anthropic API Key**
前往 [console.anthropic.com](https://console.anthropic.com) 建立 API 金鑰

**Notion Integration**

1. 前往 [notion.so/my-integrations](https://www.notion.so/my-integrations) 建立 Integration
2. 在目標 Database 頁面點 `...` → `Connect to` → 選擇你的 Integration
3. 複製 Database URL 中的 ID（32 位英數字串）

## 本地開發

### 1. 啟動本地資料庫

本地開發使用 Docker 跑 PostgreSQL（含 pgvector），需先安裝 [Docker Desktop](https://www.docker.com/products/docker-desktop/)：

```bash
docker compose up -d    # 啟動本地 DB
docker compose down     # 關閉本地 DB
docker compose ps       # 查看狀態
```

### 2. 安裝與設定

```bash
# 安裝依賴
npm install

# 設定環境變數
cp .env.example .env
# 編輯 .env，DATABASE_URL 填入：
# postgresql://postgres:localdev@localhost:5432/tech_bot

# 執行 migration
npm run db:migrate
```

### 3. 測試

```bash
# 手動觸發早上摘要（真實推播 + 寫入本地 DB）
node index.js --now morning

# 手動觸發晚上摘要
node index.js --now evening

# DRY_RUN 模式（不推播、不寫入 DB，僅看 log 輸出）
npm run test:morning
npm run test:evening

# 啟動 Bot
npm start

# 程式碼檢查
npm run lint              # ESLint
npm run format:check      # Prettier
npm test                  # Vitest
```

## CI

每次 push to main 或開 PR 時，GitHub Actions 會自動執行 4 個 job：

| Job            | 指令                           | 說明           |
| -------------- | ------------------------------ | -------------- |
| ESLint         | `npm run lint`                 | 程式碼品質檢查 |
| Prettier       | `npm run format:check`         | 格式一致性檢查 |
| Tests          | `npm test`                     | 單元測試       |
| Security Audit | `npm audit --audit-level=high` | 依賴安全掃描   |

## 部署（Railway）

[Railway](https://railway.com) 可以讓 Bot 整天執行。它是付費服務，請先確認目前的價格。

1. 在 GitHub Fork 此 repo。
2. 在 Railway 從你的 Fork 建立 Project。這時還沒有設定，第一次部署失敗是正常的。
3. 在同一個 Project 新增 PostgreSQL 資料庫，已內建 pgvector。
4. 打開 Bot 服務的 **Variables**，填入和 `.env` 相同的設定，只有資料庫不同：

    ```text
    DATABASE_URL=${{Postgres.DATABASE_URL}}
    ```

    `Postgres` 是資料庫服務的名稱，不同的話請改成你的。

5. 在 Bot 服務的 **Settings** → **Deploy**，把 **Pre-Deploy Command** 設為 `npm run db:migrate`。每次啟動前會自動建立或更新資料表。請勿使用 `db:push`，它會刪除監控用的 views。
6. 部署。Telegram 收到「✅ 新版本已上線」就是成功，傳送 `/digest` 試試看。

請先停止電腦上的 Bot：同一個 Bot Token 同時只能有一個程式在執行。

無法啟動時請看部署的 log。出現「缺少必要環境變數」時，`missing` 欄位會列出少了哪一個。

之後每次 push 都會自動重新部署，並收到「🔄 正在部署新版本...」與「✅ 新版本已上線」兩則通知。

## 授權

[MIT](LICENSE)
