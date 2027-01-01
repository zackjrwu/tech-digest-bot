import OpenAI from 'openai';
import logger from './logger.js';
import { OPENAI_API_KEY } from './config.js';

const MODEL = 'text-embedding-3-small';
const DIMENSIONS = 1536;
const BATCH_SIZE = 100; // OpenAI 單次 request 最多 2048 筆,保守設 100

let client = null;
function getClient() {
    if (!OPENAI_API_KEY) return null;
    if (!client) client = new OpenAI({ apiKey: OPENAI_API_KEY });
    return client;
}

function articleToText(article) {
    const title = article.title || '';
    const summary = article.summary || article.description || '';
    return `${title}\n${summary}`.trim();
}

/**
 * 批量產生 embedding。
 * @param {Array<{title: string, summary?: string}>} articles
 * @returns {Promise<{embeddings: Array<number[] | null>, totalTokens: number}>}
 */
export async function embedArticles(articles) {
    if (articles.length === 0) return { embeddings: [], totalTokens: 0 };
    const openai = getClient();
    if (!openai) {
        logger.warn('未設定 OPENAI_API_KEY,跳過 embedding');
        return { embeddings: articles.map(() => null), totalTokens: 0 };
    }

    const texts = articles.map(articleToText);
    const results = new Array(articles.length).fill(null);
    let totalTokens = 0;

    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
        const batch = texts.slice(i, i + BATCH_SIZE);
        try {
            const res = await openai.embeddings.create({
                model: MODEL,
                input: batch,
                dimensions: DIMENSIONS,
            });
            res.data.forEach((item, idx) => {
                results[i + idx] = item.embedding;
            });
            totalTokens += res.usage?.total_tokens ?? 0;
        } catch (err) {
            logger.error({ err: err.message, batchStart: i, batchSize: batch.length }, 'embedding 呼叫失敗');
        }
    }

    return { embeddings: results, totalTokens };
}

/**
 * 計算兩向量的 cosine similarity。
 * text-embedding-3-small 已正規化,cosine 等同點積。
 */
export function cosineSimilarity(a, b) {
    if (!a || !b || a.length !== b.length) return 0;
    let dot = 0;
    for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
    return dot;
}
