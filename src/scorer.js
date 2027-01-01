import { client, FALLBACK_MODEL, OUTPUT_CONFIG } from './claudeClient.js';
import { getResponseText } from './claudeResponse.js';
import logger from './logger.js';

const BATCH_SIZE = 20;
const SCORE_THRESHOLD = 6;
const MIN_POOL_SIZE = 15;

export { SCORE_THRESHOLD, MIN_POOL_SIZE };

export async function scoreArticles(articles) {
    if (articles.length === 0) return articles;

    const scores = new Array(articles.length).fill(null);

    for (let i = 0; i < articles.length; i += BATCH_SIZE) {
        const batch = articles.slice(i, i + BATCH_SIZE);
        const prompt = `請對以下 ${batch.length} 篇文章評分，只回傳 JSON 陣列，不要任何說明：
[{"index": 0, "score": 8}, {"index": 1, "score": 5}, ...]

評分標準：
- 10：原創研究、深度技術分析、重大產業事件
- 7-9：有實質內容的技術文章、有觀點的評論
- 4-6：一般新聞彙整、產品公告
- 1-3：標題黨、廣告軟文、內容極薄

${batch.map((a, j) => `[${j}] ${a.title}\n${a.summary || ''}`).join('\n\n')}`;

        try {
            const response = await client.messages.create({
                model: FALLBACK_MODEL,
                max_tokens: 4000, // 含思考用量
                output_config: OUTPUT_CONFIG,
                messages: [{ role: 'user', content: prompt }],
            });
            const text = getResponseText(response);
            const jsonMatch = text.match(/\[[\s\S]*\]/);
            if (!jsonMatch) {
                logger.warn({ batchStart: i }, '品質評分回傳格式異常，此批次跳過');
                continue;
            }
            const results = JSON.parse(jsonMatch[0]);
            for (const { index, score } of results) {
                if (
                    Number.isInteger(index) &&
                    index >= 0 &&
                    index < batch.length &&
                    typeof score === 'number' &&
                    score >= 1 &&
                    score <= 10
                ) {
                    scores[i + index] = score;
                }
            }
        } catch (err) {
            logger.warn({ err: err.message, batchStart: i }, '品質評分失敗，此批次跳過');
        }
    }

    return articles.map((a, i) => ({ ...a, qualityScore: scores[i] }));
}

export function filterByQuality(scoredArticles) {
    const filtered = scoredArticles.filter((a) => a.qualityScore === null || a.qualityScore >= SCORE_THRESHOLD);

    // 過濾後文章太少，退回全部避免策展失敗
    if (filtered.length < MIN_POOL_SIZE) {
        logger.warn({ afterFilter: filtered.length, minPoolSize: MIN_POOL_SIZE }, '品質過濾後文章不足，保留全部文章');
        return scoredArticles;
    }

    return filtered;
}
