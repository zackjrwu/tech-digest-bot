const errorRules = [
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
