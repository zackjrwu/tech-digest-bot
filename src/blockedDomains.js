const BLOCKED_DOMAINS = [
    'cnn.com',
    'edition.cnn.com',
    'techfixated.com',
    'news.stanford.edu',
    'newyorker.com',
    'qwen.ai',
    'arstechnica.com',
];

export function isBlockedUrl(url) {
    try {
        const hostname = new URL(url).hostname.replace('www.', '');
        return BLOCKED_DOMAINS.some((d) => hostname === d || hostname.endsWith('.' + d));
    } catch {
        // 無法解析的 URL 視同封鎖，防止進入翻譯流程後產生 source=unknown 的失敗紀錄
        return true;
    }
}
