import http from 'http';
import logger from './logger.js';
import { validateRequired, TELEGRAM_CHAT_ID, DRY_RUN, PORT, RAILWAY_GIT_COMMIT_SHA } from './config.js';
import { cleanOldUrls } from './db/index.js';
import { startScheduler } from './scheduler.js';
import { runDigest } from './digest.js';
import { startPolling, sendMessage } from './telegram/index.js';

/**
 * 啟動前準備：驗證環境變數、清理過期資料
 */
export async function prepare() {
    validateRequired();
    await cleanOldUrls();
}

/**
 * 啟動 HTTP server（Railway keep-alive）
 */
export function startServer() {
    http.createServer((_req, res) => res.end('ok')).listen(PORT);
}

/**
 * 手動觸發 digest（node index.js --now morning/evening）
 */
export async function handleManualDigest() {
    const args = process.argv.slice(2);
    if (args[0] !== '--now') return;

    const session = args[1] || 'morning';
    logger.info({ session }, '手動觸發摘要');
    await runDigest(session);
    logger.info('摘要已發送，繼續監聽回覆中');
}

/**
 * 啟動排程 + Telegram polling
 */
export function startServices() {
    startScheduler();
    startPolling();
    logger.info('News Bot 已啟動');
}

/**
 * 發送部署成功通知
 */
export function notifyDeploy() {
    if (!TELEGRAM_CHAT_ID || DRY_RUN) return;

    const commitHash = RAILWAY_GIT_COMMIT_SHA.slice(0, 7);
    const versionTag = commitHash ? ` (\`${commitHash}\`)` : '';
    sendMessage(TELEGRAM_CHAT_ID, `✅ 新版本已上線${versionTag}`).catch(() => {});
}

/**
 * 註冊 SIGTERM handler（Railway 部署時 graceful shutdown）
 */
export function registerShutdown() {
    process.on('SIGTERM', () => {
        logger.info('收到 SIGTERM，正常關閉中');
        if (TELEGRAM_CHAT_ID && !DRY_RUN) {
            sendMessage(TELEGRAM_CHAT_ID, '🔄 正在部署新版本...')
                .catch(() => {})
                .finally(() => process.exit(0));
        } else {
            process.exit(0);
        }
    });
}
