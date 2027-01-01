import crypto from 'crypto';
import logger from './logger.js';
import { TELEGRAM_CHAT_ID, DRY_RUN } from './config.js';
import { fetchAllSources } from './sources/index.js';
import { selectAndSummarize, getLastDigestArticles } from './summarizer.js';
import { broadcastDigest, clearSavedArticles, sendPlainMessage } from './telegram/index.js';
import { friendlyError } from './errorMap.js';
import {
    filterSentUrls as filterSentArticles,
    markUrlsAsSent as markAsSent,
    loadRecentEmbeddings,
    logDedupObservations,
} from './db/index.js';
import { logEvent } from './db/index.js';
import { embedArticles } from './embedding.js';
import { scoreArticles, filterByQuality } from './scorer.js';
import { findClusterDuplicates, findHistoryDuplicates, CLUSTER_THRESHOLD, HISTORY_THRESHOLD } from './deduplicator.js';

export async function runDigest(session, requestChatId = null) {
    if (requestChatId && String(requestChatId) !== String(TELEGRAM_CHAT_ID)) {
        logger.warn({ chatId: requestChatId }, '拒絕非授權 chat_id');
        return;
    }

    const sessionId = crypto.randomUUID();
    logger.info({ session, sessionId }, '開始執行摘要任務');
    try {
        const articles = await fetchAllSources();
        logger.info({ count: articles.length }, '抓到文章');

        const freshArticles = await filterSentArticles(articles);
        logger.info({ count: freshArticles.length }, '過濾後剩餘未發送文章');

        // ── 相似度去重（Phase 2：實際過濾 + 持續觀察） ──
        const { embeddings, totalTokens: embeddingTokens } = await embedArticles(freshArticles);
        const embedSuccess = embeddings.filter(Boolean).length;
        logger.info({ total: embeddings.length, success: embedSuccess, tokens: embeddingTokens }, 'embedding 產生完成');

        let historyEmbeddings = [];
        try {
            historyEmbeddings = await loadRecentEmbeddings();
        } catch (err) {
            logger.warn({ err: err.message }, '載入歷史 embedding 失敗，跳過歷史比對');
        }

        // 以觀察閾值(較寬)抓出所有配對,用於寫入 dedup_observations 持續監測;
        // 實際過濾僅對 sim >= CLUSTER_THRESHOLD / HISTORY_THRESHOLD 的項目進行。
        const clusterDups = findClusterDuplicates(freshArticles, embeddings);
        const historyDups = findHistoryDuplicates(freshArticles, embeddings, historyEmbeddings);

        const dropIndices = new Set();
        for (const d of clusterDups) {
            if (d.similarity >= CLUSTER_THRESHOLD) dropIndices.add(d.droppedIndex);
        }
        for (const d of historyDups) {
            if (d.similarity >= HISTORY_THRESHOLD) dropIndices.add(d.candidateIndex);
        }

        for (const d of clusterDups) {
            const kept = freshArticles[d.keptIndex];
            const drop = freshArticles[d.droppedIndex];
            const filtered = d.similarity >= CLUSTER_THRESHOLD;
            logger.info(
                {
                    type: 'cluster_duplicate',
                    similarity: Number(d.similarity.toFixed(3)),
                    filtered,
                    kept: { title: kept.title, source: kept.source, url: kept.url },
                    dropped: { title: drop.title, source: drop.source, url: drop.url },
                },
                `🔍 [叢集內重複${filtered ? '·過濾' : '·觀察'}] ${d.similarity.toFixed(3)}`,
            );
        }
        for (const d of historyDups) {
            const cand = freshArticles[d.candidateIndex];
            const filtered = d.similarity >= HISTORY_THRESHOLD;
            logger.info(
                {
                    type: 'history_duplicate',
                    similarity: Number(d.similarity.toFixed(3)),
                    filtered,
                    candidate: { title: cand.title, source: cand.source, url: cand.url },
                    history: { url: d.matchedUrl, createdAt: d.historyCreatedAt },
                },
                `🔍 [歷史重複${filtered ? '·過濾' : '·觀察'}] ${d.similarity.toFixed(3)}`,
            );
        }

        const dedupedArticles = freshArticles.filter((_, i) => !dropIndices.has(i));
        const dedupedEmbeddings = embeddings.filter((_, i) => !dropIndices.has(i));

        if (!DRY_RUN && embeddingTokens > 0) {
            try {
                await logEvent({ event: 'embedding', sessionId, session, inputTokens: embeddingTokens });
            } catch (err) {
                logger.warn({ err: err.message }, '寫入 embedding token 紀錄失敗');
            }
        }

        logger.info(
            {
                candidateCount: freshArticles.length,
                afterDedup: dedupedArticles.length,
                droppedCount: dropIndices.size,
                clusterPairCount: clusterDups.length,
                historyPairCount: historyDups.length,
                historyPoolSize: historyEmbeddings.length,
            },
            '相似度去重完成',
        );

        const scoredArticles = await scoreArticles(dedupedArticles);
        const qualityArticles = filterByQuality(scoredArticles);
        logger.info(
            {
                before: dedupedArticles.length,
                after: qualityArticles.length,
                filtered: dedupedArticles.length - qualityArticles.length,
            },
            '品質評分完成',
        );

        const { text: summary, inputTokens, outputTokens } = await selectAndSummarize(qualityArticles, 10);
        clearSavedArticles(); // 新一輪 digest，清空已儲存紀錄
        await broadcastDigest(summary, session);
        if (!DRY_RUN) {
            // 建立 URL → embedding 對應表，方便 mark 時帶入
            const urlToEmbedding = new Map();
            dedupedArticles.forEach((a, i) => {
                if (a.url && dedupedEmbeddings[i]) urlToEmbedding.set(a.url, dedupedEmbeddings[i]);
            });
            // 只標記 Claude 選出的 10 篇，不是全部
            const selectedUrls = Object.values(getLastDigestArticles())
                .map((a) => a.url)
                .filter(Boolean);
            const markItems = selectedUrls.map((url) => ({ url, embedding: urlToEmbedding.get(url) || null }));
            await markAsSent(markItems);
            logger.info({ count: markItems.length }, '已標記為已發送');

            // 寫入去重觀察資料(僅在正式執行時，避免 DRY_RUN 污染分析資料)
            const observationRows = [
                ...clusterDups.map((d) => {
                    const kept = freshArticles[d.keptIndex];
                    const drop = freshArticles[d.droppedIndex];
                    return {
                        sessionId,
                        type: 'cluster',
                        similarity: d.similarity.toFixed(4),
                        keptTitle: kept.title,
                        keptUrl: kept.url,
                        keptSource: kept.source,
                        droppedTitle: drop.title,
                        droppedUrl: drop.url,
                        droppedSource: drop.source,
                    };
                }),
                ...historyDups.map((d) => {
                    const cand = freshArticles[d.candidateIndex];
                    // history 類型：kept = 歷史文章（只有 URL），dropped = 今天會被過濾掉的候選
                    return {
                        sessionId,
                        type: 'history',
                        similarity: d.similarity.toFixed(4),
                        keptTitle: null,
                        keptUrl: d.matchedUrl,
                        keptSource: null,
                        droppedTitle: cand.title,
                        droppedUrl: cand.url,
                        droppedSource: cand.source,
                    };
                }),
            ];
            if (observationRows.length > 0) {
                try {
                    await logDedupObservations(observationRows);
                    logger.info({ count: observationRows.length }, '去重觀察資料已寫入 DB');
                } catch (err) {
                    logger.warn({ err: err.message }, '寫入去重觀察資料失敗');
                }
            }

            const selectedArticles = getLastDigestArticles();
            for (const [num, article] of Object.entries(selectedArticles)) {
                try {
                    await logEvent({
                        event: 'digest_sent',
                        sessionId,
                        session,
                        articleNum: Number(num),
                        title: article.title,
                        url: article.url,
                        source: article.url ? new URL(article.url).hostname : null,
                    });
                } catch (err) {
                    logger.warn({ err: err.message, articleNum: Number(num) }, '寫入 digest_sent 文章紀錄失敗');
                }
            }
            try {
                await logEvent({
                    event: 'digest_summary',
                    sessionId,
                    session,
                    articleCount: Object.keys(selectedArticles).length,
                    inputTokens,
                    outputTokens,
                });
            } catch (err) {
                logger.warn({ err: err.message }, '寫入 digest_summary 紀錄失敗');
            }
        }
    } catch (err) {
        logger.error({ session, err: err.message }, '摘要任務失敗');
        await logEvent({
            event: 'error',
            sessionId,
            session,
            failStep: 'digest',
            errorMessage: err.message,
        }).catch(() => {});
        // 排程觸發時傳 Telegram 通知；手動觸發時 re-throw 讓 handleDigest 通知使用者
        if (requestChatId) {
            throw err;
        } else {
            const chatId = TELEGRAM_CHAT_ID;
            if (chatId) {
                sendPlainMessage(chatId, friendlyError(err)).catch(() => {});
            }
        }
    }
}
