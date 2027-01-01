import { createWithFallback } from './claudeClient.js';
import { getResponseText } from './claudeResponse.js';
import { isBlockedUrl } from './blockedDomains.js';
import logger from './logger.js';

// 儲存最近一次 digest 的文章對應表（編號 → 文章資訊）
let lastDigestArticles = {};

export function getLastDigestArticles() {
    return lastDigestArticles;
}

export async function selectAndSummarize(articles, _count = 10) {
    const articleList = articles
        .map((a, i) => {
            const meta = a.score ? `Score: ${a.score}` : a.summary || '';
            return `[${i + 1}] [${a.source}] ${a.title}\nURL: ${a.url}\n${meta}`;
        })
        .join('\n\n');

    const { response, fallback } = await createWithFallback({
        max_tokens: 8000, // 含思考用量
        messages: [
            {
                role: 'user',
                content: `你是一個科技新知策展人。從以下文章中，依照下列分類與數量挑選「剛好 10 篇」，不能多也不能少，並用繁體中文摘要。

【分類配額（必須嚴格遵守，總計 10 篇）】
🛠️ 前端／開發（3 則）
  - 來源範圍：Hacker News、Dev.to、Smashing Magazine、GitHub Trending
  - 內容：React、Node.js、JavaScript、CSS、Shopify 開發、開源工具

📱 科技新知／3C／產品（4 則）
  - 來源範圍：The Verge、Engadget、9to5Google、9to5Mac、TechCrunch
  - 內容：新產品發表、3C 評測、科技業動態、App 更新

🔬 深度技術／AI／趨勢（3 則）
  - 來源範圍：MIT Technology Review、Hacker News
  - 內容：AI 發展、機器人、新興技術、產業趨勢

每篇格式如下（嚴格遵守，編號從 1 到 10 依序遞增）：
*NUM. [分類 emoji] 標題（繁體中文翻譯）*
來源：[來源名稱]
• 重點一
• 重點二
• 重點三（如有）
🔗 [原文](URL)

其中 NUM 是 1~10 的流水號，跨分類持續遞增（例如前端 1~3、科技 4~7、深度 8~10）。

---

文章清單：
${articleList}

請依照三個分類分組輸出，每組前加上分類標題，不要有其他前言或後記。
最後加上一行：
💬 *回覆編號 1~10 即可翻譯全文並儲存到 Notion*`,
            },
        ],
    });

    const text = getResponseText(response);
    const inputTokens = response.usage?.input_tokens || 0;
    const outputTokens = response.usage?.output_tokens || 0;
    if (fallback) logger.info('本次 digest 使用備用模型完成');

    // 以「每篇文章一個 block」為單位解析，block 邊界是下一篇的 *N. 開頭或結尾 💬
    // 這樣 title 與 URL 是在同一個 block 內配對，不會因為單篇缺 URL 就整體錯位
    const articleBlockPattern = /\*(\d+)\.\s*[^\s]*\s*(.+?)\*([\s\S]*?)(?=\n\s*\*\d+\.|💬|$)/g;
    const urlPattern = /\[原文\]\((https?:\/\/[^\s)]+)\)/;
    const parsed = [];
    let match;
    while ((match = articleBlockPattern.exec(text)) !== null) {
        const num = parseInt(match[1]);
        if (num < 1 || num > 10) continue;
        const title = match[2].trim();
        const urlMatch = match[3].match(urlPattern);
        parsed.push({ num, title, url: urlMatch ? urlMatch[1] : '' });
    }

    // 解析失敗的防禦性記錄：文章數不到 10 或有缺 URL 的都警告，方便日後追 Claude 格式走鐘
    const missingUrls = parsed.filter((p) => !p.url).map((p) => p.num);
    if (parsed.length !== 10 || missingUrls.length > 0) {
        logger.warn({ parsedCount: parsed.length, missingUrls }, 'digest 解析異常：文章數不符或缺 URL');
    }

    // 根據編號判斷分類（1~3 前端、4~7 科技、8~10 深度）
    function getCategory(num) {
        if (num <= 3) return '前端／開發';
        if (num <= 7) return '科技新知／3C／產品';
        return '深度技術／AI／趨勢';
    }

    // 建立編號 → 文章對應表（空 URL 也標記 blocked，使用者點到會看到友善訊息而不是「無效的 URL：」）
    lastDigestArticles = {};
    for (const { num, title, url } of parsed) {
        lastDigestArticles[num] = {
            title,
            url,
            category: getCategory(num),
            blocked: !url || isBlockedUrl(url),
        };
    }

    return { text, inputTokens, outputTokens };
}
