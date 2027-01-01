import axios from 'axios';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import { client, createWithFallback, OUTPUT_CONFIG, PRIMARY_MODEL } from './claudeClient.js';
import { getResponseText } from './claudeResponse.js';
import { ANTHROPIC_API_KEY, TRANSLATE_MODE } from './config.js';
import logger from './logger.js';
import { validateUrl, safeRequestOptions, isBlockedAddressError } from './safeUrl.js';

const MIN_CONTENT_LENGTH = 500;
const MAX_CONTENT_LENGTH = 12000;
const MAX_TRANSLATE_TOKENS = 16000; // 含思考用量

const REQUEST_HEADERS = {
    'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br',
    Connection: 'keep-alive',
    'Sec-Fetch-Dest': 'document',
    'Sec-Fetch-Mode': 'navigate',
    'Sec-Fetch-Site': 'none',
    'Sec-Fetch-User': '?1',
    'Upgrade-Insecure-Requests': '1',
};

// 翻譯模式：realtime（即時）或 batch（批次，半價）
let translateMode = TRANSLATE_MODE;

export function getTranslateMode() {
    return translateMode;
}
export function setTranslateMode(mode) {
    translateMode = mode;
}

/**
 * 從 URL 擷取文章全文
 */
export async function fetchArticleContent(url) {
    validateUrl(url);

    let html;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const { data } = await axios.get(url, { ...safeRequestOptions, headers: REQUEST_HEADERS, timeout: 15000 });
            html = data;
            break;
        } catch (err) {
            if (isBlockedAddressError(err)) throw err;
            const status = err.response?.status;
            if (status === 403) {
                throw new Error('該網站禁止機器人存取（HTTP 403），請直接點原文連結閱讀', { cause: err });
            }
            // 暫時性錯誤：網路中斷、逾時、或 5xx / 429 等可重試的 HTTP 狀態
            const isTransient = !err.response || status === 429 || status === 502 || status === 503 || status === 504;
            if (isTransient && attempt < 2) {
                logger.warn({ url, attempt: attempt + 1, status: status || err.code }, '文章擷取失敗，準備重試');
                await new Promise((r) => setTimeout(r, (attempt + 1) * 3000));
                continue;
            }
            if (isTransient) {
                const detail = status ? `HTTP ${status}` : err.code || '網路錯誤';
                throw new Error(`文章暫時無法存取（${detail}），請稍後再試`, { cause: err });
            }
            throw err;
        }
    }

    const doc = new JSDOM(html, { url });
    const reader = new Readability(doc.window.document);
    const article = reader.parse();

    if (!article || !article.textContent) {
        throw new Error('無法擷取文章內容');
    }

    const content = article.textContent.trim().slice(0, MAX_CONTENT_LENGTH);

    if (content.length < MIN_CONTENT_LENGTH) {
        throw new Error('文章內容太短，該網站可能無法正確擷取（JS 渲染頁面）');
    }

    return {
        title: article.title || '',
        content,
    };
}

function buildTranslatePrompt(title, content) {
    return `請將以下英文科技文章翻譯成流暢的繁體中文。保留專有名詞原文（如產品名、公司名），並在括號中加上中文解釋。

標題：${title}

內容：
${content}

請輸出格式：
# 翻譯後的標題

翻譯後的正文（分段落）`;
}

/**
 * 即時翻譯
 */
async function translateRealtime(title, content) {
    const { response, fallback } = await createWithFallback({
        max_tokens: MAX_TRANSLATE_TOKENS,
        messages: [{ role: 'user', content: buildTranslatePrompt(title, content) }],
    });
    if (fallback) logger.info('本次翻譯使用備用模型完成');
    const text = getResponseText(response);
    return { text, inputTokens: response.usage?.input_tokens || 0, outputTokens: response.usage?.output_tokens || 0 };
}

// Batch 中單篇請求失敗時，Claude 回傳的錯誤訊息
function batchItemError(entry) {
    return entry?.result?.error?.error?.message;
}

/**
 * Batch 翻譯（半價，需等待）
 */
async function translateBatch(title, content) {
    const batch = await client.messages.batches.create({
        requests: [
            {
                custom_id: `translate-${Date.now()}`,
                params: {
                    model: PRIMARY_MODEL,
                    max_tokens: MAX_TRANSLATE_TOKENS,
                    output_config: OUTPUT_CONFIG,
                    messages: [{ role: 'user', content: buildTranslatePrompt(title, content) }],
                },
            },
        ],
    });

    // 輪詢等待完成，超過 15 分鐘自動取消
    let status = await client.messages.batches.retrieve(batch.id);
    let pollCount = 0;
    while (status.processing_status !== 'ended') {
        await new Promise((r) => setTimeout(r, 5000));
        pollCount += 1;
        if (pollCount >= 180) {
            // 180 * 5s = 15 分鐘
            logger.warn({ batchId: batch.id }, 'Batch 超過 15 分鐘未完成，取消');
            client.messages.batches.cancel(batch.id).catch(() => {});
            throw new Error('Batch 等待逾時（超過 15 分鐘），已自動取消，請稍後重試');
        }
        status = await client.messages.batches.retrieve(batch.id);
    }

    // 用 REST API 取得結果（相容所有 SDK 版本），最多重試 2 次
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const { data: resultsText } = await axios.get(
                `https://api.anthropic.com/v1/messages/batches/${batch.id}/results`,
                {
                    headers: {
                        'x-api-key': ANTHROPIC_API_KEY,
                        'anthropic-version': '2023-06-01',
                    },
                    transformResponse: [(d) => d],
                },
            );

            const lines = resultsText.trim().split('\n').filter(Boolean);
            let entry;
            try {
                entry = JSON.parse(lines[0]);
            } catch {
                throw new Error('Batch 結果解析失敗：回傳內容非有效 JSON');
            }

            if (!entry || entry.result?.type !== 'succeeded') {
                // Claude 已給出最終結果，重新下載也不會改變，直接結束
                throw Object.assign(new Error(batchItemError(entry) || 'Batch 翻譯失敗'), { isFinal: true });
            }

            let text;
            try {
                text = getResponseText(entry.result.message);
            } catch (err) {
                throw Object.assign(err, { isFinal: true });
            }
            return {
                text,
                inputTokens: entry.result.message?.usage?.input_tokens || 0,
                outputTokens: entry.result.message?.usage?.output_tokens || 0,
            };
        } catch (err) {
            if (err.isFinal) throw err;
            lastErr = err;
            if (attempt < 2) {
                logger.warn({ attempt: attempt + 1, err: err.message }, 'Batch 結果取得失敗，重試中');
                await new Promise((r) => setTimeout(r, 2000));
            }
        }
    }
    throw lastErr;
}

/**
 * 根據目前模式翻譯文章
 */
export async function translateArticle(title, content) {
    if (translateMode === 'batch') {
        return translateBatch(title, content);
    }
    return translateRealtime(title, content);
}

/**
 * 多篇批次翻譯（一個 batch 塞多篇，只輪詢一次）
 * @param {Array<{id: string, title: string, content: string}>} items
 * @returns {Map<string, string|null>} id → 翻譯結果（null 表示該篇失敗）
 */
export async function translateBatchMultiple(items, { onParseError, onProgress, onTimeout } = {}) {
    if (items.length === 0) return new Map();

    const batch = await client.messages.batches.create({
        requests: items.map((item) => ({
            custom_id: String(item.id),
            params: {
                model: PRIMARY_MODEL,
                max_tokens: MAX_TRANSLATE_TOKENS,
                output_config: OUTPUT_CONFIG,
                messages: [{ role: 'user', content: buildTranslatePrompt(item.title, item.content) }],
            },
        })),
    });

    logger.info({ batchId: batch.id, count: items.length }, '已建立批次');

    // 輪詢等待完成：每 5 分鐘通知一次，超過 15 分鐘自動取消
    let status = await client.messages.batches.retrieve(batch.id);
    let pollCount = 0;
    while (status.processing_status !== 'ended') {
        await new Promise((r) => setTimeout(r, 5000));
        pollCount += 1;
        if (pollCount % 60 === 0) {
            // 60 * 5s = 每 5 分鐘
            onProgress?.(Math.round(pollCount / 12));
        }
        if (pollCount >= 180) {
            // 180 * 5s = 15 分鐘
            logger.warn({ batchId: batch.id }, 'Batch 超過 15 分鐘未完成，取消');
            client.messages.batches.cancel(batch.id).catch(() => {});
            onTimeout?.();
            return null;
        }
        status = await client.messages.batches.retrieve(batch.id);
    }

    // 取得結果，最多重試 2 次
    let lastErr;
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            const { data: resultsText } = await axios.get(
                `https://api.anthropic.com/v1/messages/batches/${batch.id}/results`,
                {
                    headers: {
                        'x-api-key': ANTHROPIC_API_KEY,
                        'anthropic-version': '2023-06-01',
                    },
                    transformResponse: [(d) => d],
                },
            );

            const lines = resultsText.trim().split('\n').filter(Boolean);
            const results = new Map();
            const errors = new Map();
            let inputTokens = 0;
            let outputTokens = 0;

            for (const line of lines) {
                let entry;
                try {
                    entry = JSON.parse(line);
                } catch {
                    logger.warn({ line: line.slice(0, 100) }, 'Batch 結果有一行無法解析，已跳過');
                    onParseError?.();
                    continue;
                }
                let text = null;
                let itemError = batchItemError(entry);
                if (entry.result?.type === 'succeeded') {
                    try {
                        text = getResponseText(entry.result.message);
                    } catch (err) {
                        itemError = err.message;
                    }
                }
                results.set(entry.custom_id, text);
                if (itemError) errors.set(entry.custom_id, itemError);
                inputTokens += entry.result.message?.usage?.input_tokens || 0;
                outputTokens += entry.result.message?.usage?.output_tokens || 0;
            }

            return { results, errors, inputTokens, outputTokens };
        } catch (err) {
            lastErr = err;
            if (attempt < 2) {
                logger.warn({ attempt: attempt + 1, err: err.message }, 'Batch 結果取得失敗，重試中');
                await new Promise((r) => setTimeout(r, 2000));
            }
        }
    }
    throw lastErr;
}
