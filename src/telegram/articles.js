import crypto from 'crypto';
import logger from '../logger.js';
import { getLastDigestArticles } from '../summarizer.js';
import { fetchArticleContent, translateArticle, translateBatchMultiple, getTranslateMode } from '../articleFetcher.js';
import { saveToNotion } from '../notion.js';
import { logEvent } from '../db/index.js';
import { translateErrorReason } from '../errorMap.js';
import { sendMessage, sendPlainMessage, escapeMarkdown } from './api.js';
import { checkTranslateLimit, recordTranslateSuccess } from './rateLimit.js';

// 記錄已儲存過的編號（每次新 digest 會清空）
export const savedArticles = new Set();

export function clearSavedArticles() {
    savedArticles.clear();
}

/**
 * 從使用者訊息中解析多個編號，支援 "1 3 7"、"1,3,7"、"1、3、7" 等格式
 */
export function parseArticleNumbers(text) {
    const nums = text.match(/\d+/g);
    if (!nums) return [];
    return [...new Set(nums.map(Number).filter((n) => n >= 1 && n <= 10))];
}

/**
 * 處理單篇文章：抓全文 → 翻譯 → 存 Notion
 * 翻譯失敗時不存 Notion，直接回傳原文連結讓使用者自行閱讀
 */
async function processSingleArticle(chatId, articleNum, article) {
    const source = (() => {
        try {
            return new URL(article.url).hostname.replace('www.', '');
        } catch {
            return 'unknown';
        }
    })();

    let fetchedContent = null;
    let translated = null;
    let failReason = null;

    // Step 1: 抓取全文
    try {
        fetchedContent = await fetchArticleContent(article.url);
    } catch (err) {
        failReason = `擷取文章失敗：${err.message}`;
    }

    // Step 2: 翻譯
    let inputTokens = 0;
    let outputTokens = 0;
    if (fetchedContent && !failReason) {
        try {
            const result = await translateArticle(fetchedContent.title, fetchedContent.content);
            translated = result.text;
            inputTokens = result.inputTokens;
            outputTokens = result.outputTokens;
        } catch (err) {
            failReason = `翻譯失敗：${translateErrorReason(err)}`;
        }
    }

    // 失敗時不存 Notion，直接回傳錯誤
    if (failReason) {
        logger.warn({ articleNum, reason: failReason }, '文章處理失敗');
        return { num: articleNum, title: article.title, url: article.url, success: false, error: failReason };
    }

    // Step 3: 存到 Notion
    try {
        const { url: notionUrl, pageId: notionPageId } = await saveToNotion({
            title: article.title,
            source,
            url: article.url,
            translatedContent: translated,
            category: article.category,
        });
        return {
            num: articleNum,
            title: article.title,
            url: article.url,
            notionUrl,
            notionPageId,
            success: true,
            inputTokens,
            outputTokens,
        };
    } catch (err) {
        logger.error({ articleNum, err: err.message }, '文章存 Notion 失敗');
        return {
            num: articleNum,
            title: article.title,
            url: article.url,
            success: false,
            error: `儲存 Notion 失敗：${err.message}`,
        };
    }
}

/**
 * 發送單篇文章處理結果通知（Markdown 失敗自動降級純文字）
 */
async function notifyArticleResult(chatId, num, result) {
    try {
        if (result.success) {
            await sendMessage(
                chatId,
                `✅ ${result.num}. ${escapeMarkdown(result.title)}\n🔗 [Notion](${result.notionUrl})`,
            );
        } else {
            await sendMessage(
                chatId,
                `❌ ${result.num}. ${escapeMarkdown(result.title)}\n${result.error}\n\n🔗 [原文連結](${result.url})\n\n稍後可重新輸入 *${result.num}* 再試`,
            );
        }
    } catch (notifyErr) {
        logger.warn({ articleNum: num, err: notifyErr.message }, '通知發送失敗，改用純文字');
        try {
            await sendPlainMessage(
                chatId,
                result.success
                    ? `✅ ${result.num}. ${result.title}\nNotion: ${result.notionUrl}`
                    : `❌ ${result.num}. ${result.title}\n${result.error}\n原文：${result.url}\n稍後可重新輸入 ${result.num} 再試`,
            );
        } catch {
            /* 放棄通知，不影響後續文章 */
        }
    }
}

/**
 * Batch 模式：並行抓取全文 → 一個 batch 翻譯全部 → 逐篇存 Notion 並通知
 */
async function handleBatch(chatId, valid, articles, requestStart, sessionId) {
    // Step 1: 並行抓取所有文章全文
    const fetchResults = await Promise.allSettled(
        valid.map(async (num) => {
            const content = await fetchArticleContent(articles[num].url);
            return { num, content };
        }),
    );

    const fetched = []; // 抓取成功的
    const failedFetch = []; // 抓取失敗的

    for (let i = 0; i < valid.length; i++) {
        const num = valid[i];
        if (fetchResults[i].status === 'fulfilled') {
            fetched.push({ num, ...fetchResults[i].value });
        } else {
            failedFetch.push({ num, error: fetchResults[i].reason?.message || '擷取失敗' });
        }
    }

    // Step 2: 一個 batch 送出所有翻譯
    let translationMap = new Map();
    // 記錄 translationMap 被標 null 的具體原因，讓 logs.error_message 能分辨 timeout / 整批錯誤 / 單篇失敗
    const translateFailureReasons = new Map();
    let batchInputTokens = 0;
    let batchOutputTokens = 0;
    if (fetched.length > 0) {
        await sendMessage(
            chatId,
            `📦 正在批次翻譯 ${fetched.length} 篇文章...\n通常 5 分鐘內完成，翻好會自動通知你 ☕`,
        );
        try {
            let parseErrorCount = 0;
            const batchResult = await translateBatchMultiple(
                fetched.map((f) => ({
                    id: String(f.num),
                    title: f.content.title,
                    content: f.content.content,
                })),
                {
                    onParseError: () => parseErrorCount++,
                    onProgress: (elapsedMin) => {
                        sendMessage(chatId, `⏳ 翻譯處理中，已等待 ${elapsedMin} 分鐘...`).catch(() => {});
                    },
                    onTimeout: () => {
                        sendMessage(
                            chatId,
                            `⚠️ 批次翻譯等待超過 15 分鐘，已自動取消。這通常是 API 服務端繁忙造成的，請稍後重新輸入編號再試`,
                        ).catch(() => {});
                    },
                },
            );
            if (!batchResult) {
                // timeout，全部標記為翻譯失敗
                for (const f of fetched) {
                    translationMap.set(String(f.num), null);
                    translateFailureReasons.set(String(f.num), '翻譯失敗：批次等待超時（>15 分鐘）');
                }
            } else {
                translationMap = batchResult.results;
                for (const [id, message] of batchResult.errors) {
                    translateFailureReasons.set(id, `翻譯失敗：${translateErrorReason({ message })}`);
                }
                batchInputTokens = batchResult.inputTokens;
                batchOutputTokens = batchResult.outputTokens;
            }
            // token 只記錄一次，避免每篇 translate_done 重複累加
            await logEvent({
                event: 'translate_request',
                sessionId,
                translateMode: 'batch',
                inputTokens: batchInputTokens || null,
                outputTokens: batchOutputTokens || null,
            }).catch(() => {});
            if (parseErrorCount > 0) {
                await sendMessage(chatId, `⚠️ 有 ${parseErrorCount} 篇文章的翻譯結果解析失敗，已跳過`);
            }
        } catch (err) {
            logger.error({ err: err.message }, 'Batch 翻譯整批失敗');
            // 整批失敗，全部標記為翻譯失敗
            for (const f of fetched) {
                translationMap.set(String(f.num), null);
                translateFailureReasons.set(String(f.num), `翻譯失敗：批次整批失敗（${translateErrorReason(err)}）`);
            }
        }
    }

    // Step 3: 逐篇建立 Notion 頁面並通知
    for (const num of valid) {
        const article = articles[num];
        const source = (() => {
            try {
                return new URL(article.url).hostname.replace('www.', '');
            } catch {
                return 'unknown';
            }
        })();

        const fetchFail = failedFetch.find((f) => f.num === num);
        const translated = translationMap.get(String(num));
        // 翻譯失敗時優先用 Step 2 記下的具體原因；若沒有（表示 batch 正常回來但該篇被標 null），
        // 代表是單篇層級的問題（JSON 解析失敗、API 沒回傳該篇結果等）
        const failReason = fetchFail
            ? `擷取文章失敗：${fetchFail.error}`
            : !translated
              ? translateFailureReasons.get(String(num)) || '翻譯失敗：結果解析失敗或 API 未回傳此篇'
              : null;

        // 失敗時不存 Notion，直接通知並提示重試
        if (failReason) {
            logger.warn({ articleNum: num, reason: failReason }, '文章處理失敗');
            await notifyArticleResult(chatId, num, {
                num,
                title: article.title,
                url: article.url,
                success: false,
                error: failReason,
            });
            await logEvent({
                event: 'translate_done',
                sessionId,
                articleNum: num,
                title: article.title,
                url: article.url,
                source,
                translateMode: 'batch',
                durationSec: ((Date.now() - requestStart) / 1000).toFixed(1),
                status: 'failed',
                failStep: fetchFail ? 'fetch' : 'translate',
                errorMessage: failReason,
            }).catch(() => {});
            continue;
        }

        try {
            const { url: notionUrl, pageId: notionPageId } = await saveToNotion({
                title: article.title,
                source,
                url: article.url,
                translatedContent: translated,
                category: article.category,
            });

            savedArticles.add(num);
            recordTranslateSuccess(1);
            await notifyArticleResult(chatId, num, {
                num,
                title: article.title,
                url: article.url,
                notionUrl,
                success: true,
            });

            await logEvent({
                event: 'translate_done',
                sessionId,
                articleNum: num,
                title: article.title,
                url: article.url,
                source,
                translateMode: 'batch',
                durationSec: ((Date.now() - requestStart) / 1000).toFixed(1),
                status: 'success',
                notionPageId,
            }).catch(() => {});
        } catch (err) {
            logger.error({ articleNum: num, err: err.message }, '文章存 Notion 失敗');
            await notifyArticleResult(chatId, num, {
                num,
                title: article.title,
                url: article.url,
                success: false,
                error: `儲存 Notion 失敗：${err.message}`,
            });

            await logEvent({
                event: 'translate_done',
                sessionId,
                articleNum: num,
                title: article.title,
                url: article.url,
                source,
                translateMode: 'batch',
                durationSec: ((Date.now() - requestStart) / 1000).toFixed(1),
                status: 'failed',
                failStep: 'notion',
                errorMessage: err.message,
            }).catch(() => {});
        }
    }
}

/**
 * 處理使用者傳來的編號（支援多篇）：抓全文 → 翻譯 → 存 Notion
 */
export async function handleArticleRequest(chatId, numbers) {
    const articles = getLastDigestArticles();

    // 過濾出有效的編號
    const blocked = numbers.filter((n) => articles[n]?.blocked);
    const valid = numbers.filter((n) => articles[n] && !articles[n].blocked && !savedArticles.has(n));
    const duplicate = numbers.filter((n) => savedArticles.has(n));
    const invalid = numbers.filter((n) => !articles[n]);

    if (blocked.length > 0) {
        await sendMessage(chatId, `🚫 編號 ${blocked.join(', ')} 的來源網站不支援擷取，請直接點原文連結閱讀`);
    }

    if (valid.length === 0) {
        if (duplicate.length > 0) {
            await sendMessage(chatId, `⚠️ 編號 ${duplicate.join(', ')} 已經儲存過了`);
        } else if (blocked.length === 0) {
            await sendMessage(chatId, `⚠️ 找不到這些編號的文章，請輸入 1~10`);
        }
        return;
    }

    // 速率限制：每小時最多翻譯 20 篇
    const { allowed: translateAllowed, remaining: translateRemaining } = checkTranslateLimit(valid.length);
    if (!translateAllowed) {
        await sendMessage(chatId, `🚫 每小時最多翻譯 20 篇文章，目前剩餘 ${translateRemaining} 篇額度，請稍後再試`);
        return;
    }

    const names = valid.map((n) => `${n}. ${escapeMarkdown(articles[n].title)}`).join('\n');
    const dupNote = duplicate.length > 0 ? `\n\n⚠️ 編號 ${duplicate.join(', ')} 已儲存過，跳過` : '';
    await sendMessage(chatId, `⏳ 正在處理 ${valid.length} 篇文章...\n\n${names}${dupNote}`);

    const requestStart = Date.now();
    const mode = getTranslateMode();
    const sessionId = crypto.randomUUID();

    await logEvent({
        event: 'translate_request',
        sessionId,
        translateMode: mode,
        articleCount: valid.length,
        title: valid.map((n) => `#${n}`).join(', '),
    }).catch(() => {});

    // Batch 模式且多篇：一次送出翻譯，只等一次
    if (mode === 'batch' && valid.length > 1) {
        await handleBatch(chatId, valid, articles, requestStart, sessionId);
    } else {
        // Realtime 或單篇：逐篇處理
        for (const [i, num] of valid.entries()) {
            const articleStart = Date.now();
            // 翻一篇可能要一兩分鐘，多篇時先說一聲，避免看起來像沒反應
            if (valid.length > 1) {
                await sendMessage(chatId, `🔄 正在翻譯第 ${i + 1} 篇（共 ${valid.length} 篇）...`).catch(() => {});
            }
            const result = await processSingleArticle(chatId, num, articles[num]);
            if (result.success) {
                savedArticles.add(num);
                recordTranslateSuccess(1);
            }
            await notifyArticleResult(chatId, num, result);

            const source = (() => {
                try {
                    return new URL(articles[num].url).hostname.replace('www.', '');
                } catch {
                    return 'unknown';
                }
            })();
            await logEvent({
                event: 'translate_done',
                sessionId,
                articleNum: num,
                title: articles[num].title,
                url: articles[num].url,
                source,
                translateMode: mode,
                durationSec: ((Date.now() - articleStart) / 1000).toFixed(1),
                status: result.success ? 'success' : 'failed',
                failStep: result.success
                    ? null
                    : result.error?.startsWith('擷取文章失敗')
                      ? 'fetch'
                      : result.error?.startsWith('翻譯失敗')
                        ? 'translate'
                        : result.error?.startsWith('儲存 Notion 失敗')
                          ? 'notion'
                          : 'unknown',
                errorMessage: result.error || null,
                notionPageId: result.notionPageId || null,
                inputTokens: result.inputTokens || null,
                outputTokens: result.outputTokens || null,
            }).catch(() => {});
        }
    }

    if (invalid.length > 0) {
        await sendMessage(chatId, `⚠️ 找不到編號：${invalid.join(', ')}`);
    }
}
