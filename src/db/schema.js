import { pgTable, serial, text, timestamp, integer, numeric, vector } from 'drizzle-orm/pg-core';
import { createInsertSchema } from 'drizzle-zod';

// ── 已發送文章 URL ──

export const sentUrls = pgTable('sent_urls', {
    url: text('url').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    embedding: vector('embedding', { dimensions: 1536 }),
});

// ── 操作紀錄 ──

export const logs = pgTable('logs', {
    id: serial('id').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    event: text('event').notNull(), // digest_sent | digest_summary | translate_request | translate_done | embedding | error
    session: text('session'), // morning | evening | manual
    sessionId: text('session_id'), // 同一次觸發的所有 log 共用同一個 ID
    articleNum: integer('article_num'),
    title: text('title'),
    url: text('url'), // 文章原始連結
    source: text('source'), // 網站 hostname
    translateMode: text('translate_mode'), // realtime | batch
    durationSec: numeric('duration_sec'),
    status: text('status'), // success | partial | failed
    failStep: text('fail_step'), // fetch | translate | notion | digest
    errorMessage: text('error_message'),
    articleCount: integer('article_count'),
    notionPageId: text('notion_page_id'), // Notion 頁面 ID
    inputTokens: integer('input_tokens'), // Claude API 輸入 token 數
    outputTokens: integer('output_tokens'), // Claude API 輸出 token 數
});

// ── 去重觀察紀錄（Phase 1 觀察模式用，累積樣本後決定正式閾值） ──

export const dedupObservations = pgTable('dedup_observations', {
    id: serial('id').primaryKey(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow(),
    sessionId: text('session_id'),
    type: text('type'), // cluster | history
    similarity: numeric('similarity', { precision: 5, scale: 4 }),
    keptTitle: text('kept_title'), // history 類型時可能為 null（歷史文章只有 URL）
    keptUrl: text('kept_url'),
    keptSource: text('kept_source'),
    droppedTitle: text('dropped_title'),
    droppedUrl: text('dropped_url'),
    droppedSource: text('dropped_source'),
});

// ── Zod schemas（供 insert 時驗證） ──

export const insertLogSchema = createInsertSchema(logs);
export const insertDedupObservationSchema = createInsertSchema(dedupObservations);
