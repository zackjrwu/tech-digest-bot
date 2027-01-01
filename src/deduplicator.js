import { cosineSimilarity } from './embedding.js';

// 觀察期閾值:用於收集 dedup_observations 資料(較寬,涵蓋灰色地帶)
export const OBSERVATION_THRESHOLD = 0.75;

// Phase 2 實際過濾閾值。依 2026-04 觀察資料分析決定:
// - cluster 0.77 避開 "Apple 同期人事變動但不同事件" 誤殺案例(sim 0.7642)
// - history 0.78 更保守,因為歷史比對只有 URL 可對照,無法人工再審
export const CLUSTER_THRESHOLD = 0.77;
export const HISTORY_THRESHOLD = 0.78;

// 向後相容
export const DEFAULT_THRESHOLD = OBSERVATION_THRESHOLD;

// Source 分級,數字越小越優先保留:
//  1 深度內容、2 主流媒體、3 二級媒體、4 社群/個人、5 裸連結(HN)
const SOURCE_TIER = {
    'MIT Technology Review': 1,
    'Smashing Magazine': 1,
    'The Verge': 2,
    TechCrunch: 2,
    Engadget: 3,
    '9to5Mac': 3,
    '9to5Google': 3,
    'Dev.to': 4,
    'GitHub Trending': 4,
    'Hacker News': 5,
};
const UNKNOWN_TIER = 99;

/**
 * 判斷 a 是否比 b 更值得保留。
 * 優先序:source 分級(小→大) > summary 長度(長→短) > 否則不分勝負(由呼叫端預設留先出現的)。
 */
export function isBetter(a, b) {
    const tierA = SOURCE_TIER[a.source] ?? UNKNOWN_TIER;
    const tierB = SOURCE_TIER[b.source] ?? UNKNOWN_TIER;
    if (tierA !== tierB) return tierA < tierB;
    const lenA = (a.summary || '').length;
    const lenB = (b.summary || '').length;
    return lenA > lenB;
}

/**
 * 找出本次候選文章之間的重複項。
 * 保留策略:呼叫 isBetter(j, i) 決定誰留誰丟;平手時留先出現的(原行為)。
 * @param {Array} articles
 * @param {Array<number[] | null>} embeddings
 * @param {number} threshold
 * @returns {Array<{keptIndex: number, droppedIndex: number, similarity: number}>}
 */
export function findClusterDuplicates(articles, embeddings, threshold = OBSERVATION_THRESHOLD) {
    const pairs = [];
    const dropped = new Set();
    for (let i = 0; i < articles.length; i++) {
        if (dropped.has(i) || !embeddings[i]) continue;
        for (let j = i + 1; j < articles.length; j++) {
            if (dropped.has(j) || !embeddings[j]) continue;
            const sim = cosineSimilarity(embeddings[i], embeddings[j]);
            if (sim < threshold) continue;
            if (isBetter(articles[j], articles[i])) {
                dropped.add(i);
                pairs.push({ keptIndex: j, droppedIndex: i, similarity: sim });
                break; // i 被丟棄,跳出內層;後續 j' 由外層走到時再比
            }
            dropped.add(j);
            pairs.push({ keptIndex: i, droppedIndex: j, similarity: sim });
        }
    }
    return pairs;
}

/**
 * 找出候選文章與歷史已發送文章之間的重複項。
 * 每篇候選文章最多配對一個「最相似」的歷史文章。
 * 歷史文章必勝(因為已經推播過),所以候選永遠是被丟棄的一方。
 * @param {Array} articles
 * @param {Array<number[] | null>} embeddings
 * @param {Array<{url: string, embedding: number[] | null, createdAt?: Date}>} history
 * @param {number} threshold
 * @returns {Array<{candidateIndex: number, matchedUrl: string, similarity: number, historyCreatedAt?: Date}>}
 */
export function findHistoryDuplicates(articles, embeddings, history, threshold = OBSERVATION_THRESHOLD) {
    const pairs = [];
    for (let i = 0; i < articles.length; i++) {
        if (!embeddings[i]) continue;
        let best = null;
        for (const h of history) {
            if (!h.embedding) continue;
            const sim = cosineSimilarity(embeddings[i], h.embedding);
            if (sim >= threshold && (!best || sim > best.similarity)) {
                best = {
                    candidateIndex: i,
                    matchedUrl: h.url,
                    similarity: sim,
                    historyCreatedAt: h.createdAt,
                };
            }
        }
        if (best) pairs.push(best);
    }
    return pairs;
}
