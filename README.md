# Tech Bot

[繁體中文](README.zh-TW.md)

**Ten tech stories worth reading, twice a day, in Telegram.**

Tech Bot reads 10 tech sources, removes stories it has already seen, and asks Claude to pick and summarize the 10 best. Reply with a number and it translates the full article and saves it to Notion.

It is a personal bot for one Telegram chat. Its messages, prompts and code comments are in Traditional Chinese.

## How it works

```mermaid
flowchart TD
    A[10 sources, up to 79 articles] --> B[Drop links already sent]
    B --> C[Drop the same story from different sites]
    C --> D[Haiku scores each article from 1 to 10]
    D --> E[Sonnet picks 10 and summarizes them]
    E --> F[Telegram]
    F -- reply 1 3 7 --> G[Translate the full articles]
    G --> H[Notion]
```

- **Same story, one entry.** Article embeddings are compared with each other and with the last seven days. The thresholds (0.77 and 0.78) were set from logged pairs, including two different Apple stories that scored 0.76.
- **The cheap model goes first.** Haiku filters, Sonnet writes. Translations can use the Batch API at half price, and `/cost` shows what was spent.
- **One failure does not stop the digest.** A source that is down is skipped, and when Sonnet is overloaded Haiku takes over.
- **It reports its own problems.** A weekly check looks at failure rates and opens a GitHub issue when something looks wrong.
- **Links are not trusted.** Article URLs, every redirect and every resolved address are checked, so a link cannot reach the internal network.

## Sources

| Category         | Sources                                                 |
| ---------------- | ------------------------------------------------------- |
| Development      | Hacker News, Dev.to, Smashing Magazine, GitHub Trending |
| Products         | The Verge, Engadget, 9to5Google, 9to5Mac, TechCrunch    |
| Deep tech and AI | MIT Technology Review, Hacker News                      |

## Commands

| Command                         | Action                                     |
| ------------------------------- | ------------------------------------------ |
| `1` to `10`, or `1 3 7`         | Translate articles and save them to Notion |
| `/digest`                       | Make a new digest now                      |
| `/list`                         | Show the current 10 articles again         |
| `/mode batch`, `/mode realtime` | Half price in a few minutes, or right away |
| `/cost`                         | Show API spending                          |
| `/help`                         | Show help                                  |

## Set it up

You need Node.js 24 and [Docker](https://www.docker.com/products/docker-desktop/).

### 1. Download

```sh
git clone https://github.com/zackjrwu/tech-digest-bot.git
cd tech-digest-bot
npm install
cp .env.example .env
```

All settings go in `.env`. Git ignores this file. Never commit it or share what is in it.

### 2. Fill in the required settings

| Setting              | Where to get it                                                                                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN` | In Telegram, send `/newbot` to [@BotFather](https://t.me/BotFather) and copy the token                                                                                       |
| `TELEGRAM_CHAT_ID`   | Send your new bot any message, open `https://api.telegram.org/bot<TOKEN>/getUpdates` in a browser, and copy the number in `message.chat.id`. Do this before starting the bot |
| `ANTHROPIC_API_KEY`  | Create a key in the [Anthropic Console](https://console.anthropic.com)                                                                                                       |
| `DATABASE_URL`       | For the local database below: `postgresql://postgres:localdev@localhost:5432/tech_bot`                                                                                       |

The bot only answers the chat in `TELEGRAM_CHAT_ID` and ignores everyone else.

### 3. Add the optional settings

| Setting                                | What it adds                                                                                                                                                                                                          |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NOTION_API_KEY`, `NOTION_DATABASE_ID` | Saves translations to Notion. Create an [integration](https://www.notion.so/my-integrations), open your database, choose `...` → `Connect to` → your integration, then copy the 32-character ID from the database URL |
| `OPENAI_API_KEY`                       | Detects the same story on different sites                                                                                                                                                                             |
| `GITHUB_TOKEN`, `GITHUB_REPO`          | Opens an issue when the weekly check finds a problem. `GITHUB_REPO` looks like `owner/repo`                                                                                                                           |
| `TRANSLATE_MODE`                       | Translation mode at startup: `realtime` (default) or `batch`. `/mode` changes it until the next restart                                                                                                               |

### 4. Start

```sh
docker compose up -d     # start PostgreSQL
npm run db:migrate       # create the tables
npm run test:morning     # try it: prints to the log, sends nothing to Telegram
npm start                # run the bot
```

Press `Ctrl+C` to stop the trial run once the log shows the digest. The trial calls the real APIs, so it costs a little.

The bot sends a digest at 08:00 and 20:00 Taiwan time while it is running. Send it `/digest` to get one right away. To keep it running all day, deploy it.

## Deploy to Railway

[Railway](https://railway.com) runs the bot all day. It is a paid service, so check its current pricing first.

1. Fork this repository on GitHub.
2. In Railway, create a project from your fork. The first deployment fails because the settings are still missing.
3. In the same project, add a PostgreSQL database. It already includes pgvector.
4. Open the bot service, go to **Variables**, and add the same settings as in your `.env`, except for the database:

    ```text
    DATABASE_URL=${{Postgres.DATABASE_URL}}
    ```

    `Postgres` is the name of the database service. Change it if yours is different.

5. In the bot service, go to **Settings** → **Deploy** and set the **Pre-Deploy Command** to `npm run db:migrate`. It creates the tables, and applies later changes, before each start.
6. Deploy. Telegram shows `✅ 新版本已上線` when the bot is running. Send `/digest` to try it.

Stop the bot on your computer first: Telegram allows only one running copy per bot token.

If it does not start, open the deployment logs. `缺少必要環境變數` means a required setting is missing, and the `missing` field names it.

More detail, in Chinese: [architecture](docs/architecture.md) and [monitoring](docs/monitoring.md).

## License

[MIT](LICENSE)
