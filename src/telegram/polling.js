import axios from 'axios';
import logger from '../logger.js';
import { TELEGRAM_CHAT_ID, DRY_RUN } from '../config.js';
import { TELEGRAM_API } from './api.js';
import { handleHelp, handleList, handleCost, handleDigest, handleMode } from './commands.js';
import { handleArticleRequest, parseArticleNumbers } from './articles.js';

const AUTHORIZED_CHAT_ID = String(TELEGRAM_CHAT_ID);

let pollingOffset = 0;

export function startPolling() {
    if (DRY_RUN) {
        logger.info('DRY RUN: 跳過 Telegram polling');
        return;
    }

    logger.info('Telegram polling 已啟動，等待回覆');
    poll(0);
}

async function poll(failCount) {
    try {
        const { data } = await axios.get(`${TELEGRAM_API}/getUpdates`, {
            params: {
                offset: pollingOffset,
                timeout: 30,
                allowed_updates: JSON.stringify(['message']),
            },
            timeout: 35000,
        });

        if (data.ok && data.result.length > 0) {
            for (const update of data.result) {
                pollingOffset = update.update_id + 1;
                const msg = update.message;
                if (!msg || !msg.text) continue;

                const chatId = String(msg.chat.id);
                if (chatId !== AUTHORIZED_CHAT_ID) continue;

                await routeMessage(chatId, msg.text.trim());
            }
        }

        // 成功後重置失敗計數，繼續正常輪詢
        setTimeout(() => poll(0), 500);
    } catch (err) {
        // timeout (ECONNABORTED) 是 long polling 的正常行為，不計入失敗
        if (err.code === 'ECONNABORTED') {
            setTimeout(() => poll(0), 500);
            return;
        }

        // 其他錯誤使用 exponential backoff，上限 16 秒
        const nextFailCount = failCount + 1;
        const backoffMs = Math.min(1000 * 2 ** failCount, 16000);
        logger.error(
            { err: err.message, backoffSec: backoffMs / 1000, failCount: nextFailCount },
            'Polling 錯誤，重試中',
        );
        setTimeout(() => poll(nextFailCount), backoffMs);
    }
}

function runCommand(label, promise) {
    promise.catch((err) => logger.error({ command: label, err: err.message }, '指令執行失敗'));
}

async function routeMessage(chatId, text) {
    const [command, ...args] = text.split(/\s+/);

    switch (command) {
        case '/help':
        case '/start':
            runCommand('/help', handleHelp(chatId));
            break;
        case '/list':
            runCommand('/list', handleList(chatId));
            break;
        case '/cost':
            runCommand('/cost', handleCost(chatId));
            break;
        case '/digest':
            runCommand('/digest', handleDigest(chatId));
            break;
        case '/mode':
            runCommand('/mode', handleMode(chatId, args[0] || ''));
            break;
        default: {
            const numbers = parseArticleNumbers(text);
            if (numbers.length > 0) {
                runCommand('article', handleArticleRequest(chatId, numbers));
            }
        }
    }
}
