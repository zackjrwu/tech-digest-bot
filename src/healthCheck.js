import axios from 'axios';
import { db } from './db/index.js';
import { sql } from 'drizzle-orm';
import { GITHUB_TOKEN, GITHUB_REPO, DRY_RUN } from './config.js';
import logger from './logger.js';

export async function runHealthCheck() {
    logger.info('開始每週健康檢查');

    const [sourceHealth, unknownUrls, errorCategories] = await Promise.all([
        db.execute(sql`SELECT * FROM v_source_health ORDER BY fail_rate_pct DESC`),
        db.execute(sql`SELECT * FROM v_unknown_urls_7d LIMIT 5`),
        db.execute(sql`SELECT * FROM v_error_categories_30d ORDER BY n DESC`),
    ]);

    const badSources = sourceHealth.rows.filter((r) => parseFloat(r.fail_rate_pct) > 50 && parseInt(r.total) >= 3);
    const unknownCount = unknownUrls.rows.length;
    const badErrors = errorCategories.rows.filter((r) => parseInt(r.n) > 10);

    const hasIssues = badSources.length > 0 || unknownCount > 0 || badErrors.length > 0;

    if (!hasIssues) {
        logger.info('每週健康檢查完成 — 無異常');
        return;
    }

    logger.warn({ badSources: badSources.length, unknownCount, badErrors: badErrors.length }, '健康檢查發現問題');

    const body = buildIssueBody(badSources, unknownCount, badErrors);

    if (DRY_RUN) {
        logger.info({ body }, '[DRY_RUN] 跳過開 GitHub Issue');
        return;
    }

    if (!GITHUB_TOKEN || !GITHUB_REPO) {
        logger.warn('未設定 GITHUB_TOKEN 或 GITHUB_REPO，跳過開 Issue');
        return;
    }

    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(GITHUB_REPO)) {
        logger.error({ GITHUB_REPO }, 'GITHUB_REPO 格式無效，應為 owner/repo');
        return;
    }

    try {
        await axios.post(
            `https://api.github.com/repos/${GITHUB_REPO}/issues`,
            { title: 'Source Health Alert', body, labels: ['health-check'] },
            {
                headers: {
                    Authorization: `Bearer ${GITHUB_TOKEN}`,
                    Accept: 'application/vnd.github+json',
                },
            },
        );
        logger.info('GitHub Issue 已建立');
    } catch (err) {
        logger.error({ err }, '建立 GitHub Issue 失敗');
    }
}

const esc = (s) => String(s).replace(/\|/g, '\\|');

function buildIssueBody(badSources, unknownCount, badErrors) {
    const lines = ['## 每週健康檢查發現以下問題\n'];

    if (badSources.length > 0) {
        lines.push('### 失敗率過高的 Sources（> 50%）\n');
        lines.push('| Source | 失敗 | 成功 | 失敗率 | 總計 |');
        lines.push('|--------|------|------|--------|------|');
        for (const r of badSources) {
            lines.push(`| ${esc(r.source)} | ${r.failed} | ${r.success} | ${r.fail_rate_pct}% | ${r.total} |`);
        }
        lines.push('\n**建議：** 將上述 source 加入 `src/blockedDomains.js`\n');
    }

    if (unknownCount > 0) {
        lines.push('### 解析器異常（unknown source）\n');
        lines.push(`最近 7 天有 ${unknownCount} 筆 unknown source 錯誤，解析器可能損壞。`);
        lines.push('**建議：** 檢查 `src/sources/index.js` 的 URL 解析邏輯\n');
    }

    if (badErrors.length > 0) {
        lines.push('### 高頻錯誤類型（> 10 次）\n');
        lines.push('| 步驟 | 錯誤類型 | 次數 |');
        lines.push('|------|----------|------|');
        for (const r of badErrors) {
            lines.push(`| ${esc(r.fail_step)} | ${esc(r.err_category)} | ${r.n} |`);
        }
        lines.push('\n**建議：** 修復對應程式碼錯誤\n');
    }

    return lines.join('\n');
}
