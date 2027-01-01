import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { inArray, isNotNull, lt, sql } from 'drizzle-orm';
import { sentUrls, logs, dedupObservations, insertLogSchema, insertDedupObservationSchema } from './schema.js';
import { DATABASE_URL, RAILWAY_ENVIRONMENT } from '../config.js';

const { Pool } = pg;

// Railway 內網 (.railway.internal) 不需要 SSL
// Railway 公網 (proxy.rlwy.net) 需要 SSL，但 Railway 使用自簽憑證，需 rejectUnauthorized: false
// 本地開發不需要 SSL
const isInternal = DATABASE_URL?.includes('.railway.internal');
const isRailway = !!RAILWAY_ENVIRONMENT;

const pool = new Pool({
    connectionString: DATABASE_URL,
    ssl: isRailway && !isInternal ? { rejectUnauthorized: false } : false,
});

export const db = drizzle(pool);

// ── sent_urls ──

export async function filterSentUrls(articles) {
    if (articles.length === 0) return [];
    const urls = articles.map((a) => a.url).filter(Boolean);
    const rows = await db.select({ url: sentUrls.url }).from(sentUrls).where(inArray(sentUrls.url, urls));
    const sentSet = new Set(rows.map((r) => r.url));
    return articles.filter((a) => a.url && !sentSet.has(a.url));
}

/**
 * 標記文章為已發送。items 可為字串(URL)或 {url, embedding} 物件。
 * embedding 為 null 時只寫入 URL。
 */
export async function markUrlsAsSent(items) {
    if (items.length === 0) return;
    const values = items.map((item) => {
        if (typeof item === 'string') return { url: item };
        return { url: item.url, embedding: item.embedding || null };
    });
    await db.insert(sentUrls).values(values).onConflictDoNothing();
}

/**
 * 載入最近 7 天內有 embedding 的 sent_urls,供歷史比對使用。
 * pgvector 欄位從 driver 讀出時可能是字串("[0.1,0.2,...]")或陣列,統一正規化為 number[]。
 */
export async function loadRecentEmbeddings() {
    const rows = await db
        .select({ url: sentUrls.url, embedding: sentUrls.embedding, createdAt: sentUrls.createdAt })
        .from(sentUrls)
        .where(isNotNull(sentUrls.embedding));
    return rows.map((r) => ({ ...r, embedding: parseEmbedding(r.embedding) })).filter((r) => r.embedding);
}

function parseEmbedding(raw) {
    if (!raw) return null;
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }
    return null;
}

export async function cleanOldUrls() {
    await db.delete(sentUrls).where(lt(sentUrls.createdAt, sql`NOW() - INTERVAL '7 days'`));
}

// ── logs ──

export async function logEvent(data) {
    const parsed = insertLogSchema.parse(data);
    await db.insert(logs).values(parsed);
}

/**
 * 批量寫入去重觀察紀錄(Phase 1 觀察模式)。
 * 失敗時只記 warn,不中斷 digest。
 */
export async function logDedupObservations(rows) {
    if (rows.length === 0) return;
    const parsed = rows.map((r) => insertDedupObservationSchema.parse(r));
    await db.insert(dedupObservations).values(parsed);
}

export async function queryCost() {
    const costExpr = sql`
        ROUND(
            SUM(CASE WHEN translate_mode = 'batch' THEN input_tokens * 0.0000015 ELSE input_tokens * 0.000003 END) +
            SUM(CASE WHEN translate_mode = 'batch' THEN output_tokens * 0.0000075 ELSE output_tokens * 0.000015 END)
        , 4)
    `;
    const [totalRes, monthRes, digestRes, realtimeRes, batchRes, embeddingRes, embeddingMonthRes] = await Promise.all([
        db.execute(
            sql`SELECT ${costExpr} AS usd FROM logs WHERE input_tokens IS NOT NULL AND event != 'embedding' AND id > 39`,
        ),
        db.execute(
            sql`SELECT ${costExpr} AS usd FROM logs WHERE input_tokens IS NOT NULL AND event != 'embedding' AND id > 39 AND created_at >= DATE_TRUNC('month', NOW())`,
        ),
        db.execute(
            sql`SELECT ROUND(SUM(input_tokens * 0.000003 + output_tokens * 0.000015), 4) AS usd FROM logs WHERE input_tokens IS NOT NULL AND event IN ('digest_sent', 'digest_summary')`,
        ),
        db.execute(
            sql`SELECT ROUND(SUM(input_tokens * 0.000003 + output_tokens * 0.000015), 4) AS usd FROM logs WHERE input_tokens IS NOT NULL AND translate_mode = 'realtime'`,
        ),
        db.execute(
            sql`SELECT ROUND(SUM(input_tokens * 0.0000015 + output_tokens * 0.0000075), 4) AS usd FROM logs WHERE input_tokens IS NOT NULL AND translate_mode = 'batch' AND event = 'translate_request' AND id > 39`,
        ),
        db.execute(sql`SELECT ROUND(SUM(input_tokens * 0.00000002), 6) AS usd FROM logs WHERE event = 'embedding'`),
        db.execute(
            sql`SELECT ROUND(SUM(input_tokens * 0.00000002), 6) AS usd FROM logs WHERE event = 'embedding' AND created_at >= DATE_TRUNC('month', NOW())`,
        ),
    ]);
    const claudeTotal = parseFloat(totalRes.rows[0]?.usd || 0);
    const claudeMonth = parseFloat(monthRes.rows[0]?.usd || 0);
    const embeddingTotal = parseFloat(embeddingRes.rows[0]?.usd || 0);
    const embeddingMonth = parseFloat(embeddingMonthRes.rows[0]?.usd || 0);
    return {
        total: (claudeTotal + embeddingTotal).toFixed(4),
        month: (claudeMonth + embeddingMonth).toFixed(4),
        digest: digestRes.rows[0]?.usd || 0,
        realtime: realtimeRes.rows[0]?.usd || 0,
        batch: batchRes.rows[0]?.usd || 0,
        embedding: embeddingTotal.toFixed(6),
    };
}
