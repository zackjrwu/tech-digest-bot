// 集中管理所有環境變數，統一驗證與匯出
// 其他檔案應從此處 import，不直接讀取 process.env
import logger from './logger.js';

// ── 必填 ──
export const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
export const TELEGRAM_CHAT_ID = process.env.TELEGRAM_CHAT_ID;
export const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
export const DATABASE_URL = process.env.DATABASE_URL;

// ── 選填 ──
export const NOTION_API_KEY = process.env.NOTION_API_KEY || '';
export const NOTION_DATABASE_ID = process.env.NOTION_DATABASE_ID || '';
export const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
export const GITHUB_TOKEN = process.env.GITHUB_TOKEN || '';
export const GITHUB_REPO = process.env.GITHUB_REPO || '';
// 啟動時的翻譯模式：realtime 或 batch，可用 /mode 臨時切換
export const TRANSLATE_MODE = (process.env.TRANSLATE_MODE || 'realtime').trim().toLowerCase();
export const PORT = process.env.PORT || 3000;
export const DRY_RUN = !!process.env.DRY_RUN;
export const RAILWAY_ENVIRONMENT = process.env.RAILWAY_ENVIRONMENT || '';
export const RAILWAY_GIT_COMMIT_SHA = process.env.RAILWAY_GIT_COMMIT_SHA || '';

/**
 * 啟動時驗證必要環境變數，缺少則中止程式
 */
export function validateRequired() {
    const required = { TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID, ANTHROPIC_API_KEY, DATABASE_URL };
    const missing = Object.entries(required)
        .filter(([, v]) => !v)
        .map(([k]) => k);
    if (missing.length > 0) {
        logger.fatal({ missing }, '缺少必要環境變數');
        process.exit(1);
    }
    if (!['realtime', 'batch'].includes(TRANSLATE_MODE)) {
        logger.fatal({ TRANSLATE_MODE }, 'TRANSLATE_MODE 只能是 realtime 或 batch');
        process.exit(1);
    }
    if (!NOTION_API_KEY || !NOTION_DATABASE_ID) {
        logger.warn('未設定 NOTION_API_KEY 或 NOTION_DATABASE_ID，回覆編號儲存功能將無法使用');
    }
}
