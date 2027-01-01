const NO_CREDIT_MESSAGE = '💳 Claude 額度用完了，請到 console.anthropic.com 的 Billing 加值後再試';

function isOutOfCredit(err) {
    return err.status === 402 || /credit balance is too low/i.test(err.message || '');
}

const errorRules = [
    {
        match: isOutOfCredit,
        userMessage: NO_CREDIT_MESSAGE,
    },
    {
        match: (err) => err.status === 529 || err.message?.includes('overloaded'),
        userMessage: '⚠️ Claude API 伺服器忙碌中，請稍後再試',
    },
    {
        match: (err) => err.status === 429 || err.message?.includes('rate_limit'),
        userMessage: '⚠️ API 請求過於頻繁，請稍後再試',
    },
    {
        match: (err) => err.status === 401 || err.message?.includes('authentication'),
        userMessage: '🔑 API 金鑰無效或過期，請聯繫管理員',
    },
    {
        match: (err) => err.code === 'ECONNABORTED' || err.code === 'ETIMEDOUT',
        userMessage: '⚠️ 請求逾時，請稍後再試',
    },
    {
        match: (err) => err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED',
        userMessage: '⚠️ 網路連線異常，請稍後再試',
    },
];

export function friendlyError(err) {
    const rule = errorRules.find((r) => r.match(err));
    return rule ? rule.userMessage : `❌ 發生未預期的錯誤，請稍後再試`;
}

/**
 * 翻譯失敗的原因：額度不足時給明確說明，其餘保留原始訊息方便查問題
 */
export function translateErrorReason(err) {
    return isOutOfCredit(err) ? NO_CREDIT_MESSAGE : err.message;
}
