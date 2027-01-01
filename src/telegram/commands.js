import logger from '../logger.js';
import { getLastDigestArticles } from '../summarizer.js';
import { getTranslateMode, setTranslateMode } from '../articleFetcher.js';
import { runDigest } from '../digest.js';
import { queryCost } from '../db/index.js';
import { friendlyError } from '../errorMap.js';
import { sendMessage, sendPlainMessage, escapeMarkdown } from './api.js';
import { savedArticles } from './articles.js';
import { checkDigestLimit, recordDigest } from './rateLimit.js';

export async function handleHelp(chatId) {
    const mode = getTranslateMode();
    await sendMessage(
        chatId,
        `📖 *指令說明*\n\n` +
            `*1~10* — 輸入編號儲存文章到 Notion（可多篇：1 3 7）\n` +
            `*/digest* — 立即觸發一輪新的科技摘要\n` +
            `*/list* — 重新顯示目前 10 篇文章清單\n` +
            `*/mode* — 查看/切換翻譯模式（realtime｜batch）\n` +
            `*/cost* — 查看 API 花費統計\n` +
            `*/help* — 顯示此說明\n\n` +
            `目前模式：*${mode}*`,
    );
}

export async function handleList(chatId) {
    const articles = getLastDigestArticles();
    const keys = Object.keys(articles)
        .map(Number)
        .sort((a, b) => a - b);

    if (keys.length === 0) {
        await sendMessage(chatId, '⚠️ 目前沒有文章清單，請等待下一次推播或輸入 /digest');
        return;
    }

    const saved = [...savedArticles];
    const lines = keys.map((n) => {
        const mark = articles[n].blocked ? '🚫' : saved.includes(n) ? '✅' : '📄';
        return `${mark} *${n}.* ${escapeMarkdown(articles[n].title)}`;
    });

    await sendMessage(chatId, `📋 *目前文章清單*\n\n${lines.join('\n')}\n\n💬 輸入編號即可翻譯並儲存`);
}

export async function handleMode(chatId, arg) {
    if (!arg) {
        const mode = getTranslateMode();
        const desc = mode === 'batch' ? '📦 *Batch*（半價，需等幾分鐘）' : '⚡ *Realtime*（即時，標準價格）';
        await sendMessage(chatId, `目前翻譯模式：${desc}\n\n切換：/mode batch 或 /mode realtime`);
        return;
    }

    if (arg === 'batch') {
        setTranslateMode('batch');
        await sendMessage(chatId, '✅ 已切換為 *Batch* 模式（半價，需等幾分鐘）');
    } else if (arg === 'realtime') {
        setTranslateMode('realtime');
        await sendMessage(chatId, '✅ 已切換為 *Realtime* 模式（即時翻譯）');
    } else {
        await sendMessage(chatId, '⚠️ 請使用 /mode batch 或 /mode realtime');
    }
}

export async function handleCost(chatId) {
    const { total, month, digest, realtime, batch, embedding } = await queryCost();
    await sendMessage(
        chatId,
        `💰 *API 花費統計*\n\n` +
            `本月：$${month}\n` +
            `總計：$${total}\n\n` +
            `📊 *細項（Claude）*\n` +
            `Digest 策展：$${digest}\n` +
            `Realtime 翻譯：$${realtime}\n` +
            `Batch 翻譯：$${batch}\n\n` +
            `📊 *細項（OpenAI）*\n` +
            `Embedding 去重：$${embedding}`,
    );
}

export async function handleDigest(chatId) {
    const { allowed, remaining } = checkDigestLimit();
    if (!allowed) {
        await sendMessage(
            chatId,
            `🚫 每小時最多觸發 3 次 /digest，請稍後再試\n\n💡 輸入 /list 可以重新查看目前的文章清單`,
        );
        return;
    }

    recordDigest();
    await sendMessage(chatId, `⏳ 正在抓取最新文章...（本小時剩餘 ${remaining - 1} 次）`);
    try {
        await runDigest('manual', chatId);
    } catch (err) {
        logger.error({ err: err.message }, '/digest 指令失敗');
        await sendPlainMessage(chatId, friendlyError(err));
    }
}
