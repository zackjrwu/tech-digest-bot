-- 監控用 View：來源健康度（30 天）
-- 行動準則：fail_rate_pct > 50% 且 total >= 3 → 加進 BLOCKED_DOMAINS
DROP VIEW IF EXISTS v_source_health;
--> statement-breakpoint
CREATE VIEW v_source_health AS
SELECT
    source,
    COUNT(*) FILTER (WHERE status = 'failed') AS failed,
    COUNT(*) FILTER (WHERE status = 'success') AS success,
    ROUND(100.0 * COUNT(*) FILTER (WHERE status = 'failed') / COUNT(*), 1) AS fail_rate_pct,
    COUNT(*) AS total
FROM logs
WHERE event = 'translate_done'
    AND created_at > NOW() - INTERVAL '30 days'
    AND source IS NOT NULL
GROUP BY source
HAVING COUNT(*) >= 3;
--> statement-breakpoint

-- 監控用 View：unknown source 的失敗（7 天）
-- 行動準則：有資料 → 解析器又壞了，去看 Railway log 搜「digest 解析異常」
DROP VIEW IF EXISTS v_unknown_urls_7d;
--> statement-breakpoint
CREATE VIEW v_unknown_urls_7d AS
SELECT id, created_at, session_id, article_num, title, url, error_message
FROM logs
WHERE event = 'translate_done'
    AND status = 'failed'
    AND source = 'unknown'
    AND created_at > NOW() - INTERVAL '7 days';
--> statement-breakpoint

-- 監控用 View：錯誤類型分佈（30 天，找 code bug 用）
-- 行動準則：同一個 err_category 出現 > 10 次 → 該修 code 了
DROP VIEW IF EXISTS v_error_categories_30d;
--> statement-breakpoint
CREATE VIEW v_error_categories_30d AS
SELECT
    fail_step,
    SPLIT_PART(error_message, '：', 1) AS err_category,
    COUNT(*) AS n
FROM logs
WHERE status = 'failed'
    AND created_at > NOW() - INTERVAL '30 days'
GROUP BY fail_step, err_category;
