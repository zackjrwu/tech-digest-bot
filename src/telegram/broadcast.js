import logger from '../logger.js';
import { TELEGRAM_CHAT_ID, DRY_RUN } from '../config.js';
import { getLastDigestArticles } from '../summarizer.js';
import { sendMessage } from './api.js';

export async function broadcastDigest(text, session) {
    const chatId = TELEGRAM_CHAT_ID;
    const headers = {
        morning: '☀️ *早安！今日科技新知*\n\n',
        evening: '🌙 *晚間科技新知*\n\n',
        manual: '🔄 *最新科技新知*\n\n',
    };
    const header = headers[session] || headers.manual;

    const articles = getLastDigestArticles();
    const blockedNums = Object.entries(articles)
        .filter(([, a]) => a.blocked)
        .map(([num]) => num);
    const blockedNote =
        blockedNums.length > 0 ? `\n\n🚫 編號 ${blockedNums.join(', ')} 來源網站不支援擷取，僅供瀏覽原文` : '';

    const footer = '\n\n─────────────\n⚡ Powered by Claude';
    const fullMessage = header + text + blockedNote + footer;

    if (DRY_RUN) {
        logger.info({ message: fullMessage }, 'DRY RUN: 不發送 Telegram，摘要內容如下');
        return;
    }

    await sendMessage(chatId, fullMessage);
    logger.info({ session }, '已推播摘要');
}
