/**
 * 取出 Claude 回覆的文字。新款模型會先回傳 thinking 區塊，不能固定讀第一段
 */
export function getResponseText(message) {
    if (message?.stop_reason === 'refusal') {
        throw new Error('Claude 拒絕處理這篇內容（安全機制），請直接閱讀原文');
    }
    const text = (message?.content || [])
        .filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join('');
    if (!text) {
        throw new Error(
            message?.stop_reason === 'max_tokens' ? 'Claude 回覆超過長度上限，沒有產生內容' : 'Claude 回傳空內容',
        );
    }
    return text;
}
