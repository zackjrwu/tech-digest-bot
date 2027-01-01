import { Client } from '@notionhq/client';
import axios from 'axios';
import { NOTION_API_KEY, NOTION_DATABASE_ID } from './config.js';
import logger from './logger.js';

const notion = new Client({ auth: NOTION_API_KEY });
const databaseId = NOTION_DATABASE_ID;

let dbInitializedPromise = null;

/**
 * 確保 Notion Database 有「分類」欄位（用 REST API 直接呼叫）
 */
async function ensureDbSchema() {
    if (dbInitializedPromise) return dbInitializedPromise;
    dbInitializedPromise = (async () => {
        try {
            await axios.patch(
                `https://api.notion.com/v1/databases/${databaseId}`,
                {
                    properties: {
                        分類: {
                            select: {
                                options: [
                                    { name: '前端／開發', color: 'blue' },
                                    { name: '科技新知／3C／產品', color: 'green' },
                                    { name: '深度技術／AI／趨勢', color: 'purple' },
                                ],
                            },
                        },
                        儲存日期: {
                            date: {},
                        },
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${NOTION_API_KEY}`,
                        'Notion-Version': '2022-06-28',
                        'Content-Type': 'application/json',
                    },
                },
            );
            logger.info('Notion DB schema 已建立分類欄位');
        } catch (err) {
            logger.warn({ err: err.response?.data?.message || err.message }, 'Notion DB schema 更新失敗（可能已存在）');
        }
    })();
    return dbInitializedPromise;
}

/**
 * 將翻譯後的文章儲存到 Notion Database
 */
export async function saveToNotion({ title, source, url, translatedContent, category }) {
    await ensureDbSchema();

    // 將翻譯內容拆成 Notion block（每個 block 最多 2000 字元）
    const contentBlocks = splitToBlocks(translatedContent);

    const properties = {
        // Title 欄位（Notion 預設的 Name/標題）
        title: {
            title: [{ text: { content: title } }],
        },
    };

    if (category) {
        properties['分類'] = {
            select: { name: category },
        };
    }

    properties['儲存日期'] = {
        date: { start: new Date().toISOString().split('T')[0] },
    };

    const headerBlocks = [];

    if (url) {
        headerBlocks.push({
            type: 'callout',
            callout: {
                icon: { emoji: '🔗' },
                rich_text: [{ text: { content: '原文：' } }, { text: { content: url, link: { url } } }],
            },
        });
    }

    headerBlocks.push(
        {
            type: 'callout',
            callout: {
                icon: { emoji: '📰' },
                rich_text: [{ text: { content: `來源：${source}` } }],
            },
        },
        { type: 'divider', divider: {} },
    );

    const allBlocks = [...headerBlocks, ...contentBlocks];

    // Notion API 每次最多 100 個 block，先用前 100 個建頁面，剩下的分批 append
    const firstBatch = allBlocks.slice(0, 100);
    const remaining = allBlocks.slice(100);

    const page = await notion.pages.create({
        parent: { database_id: databaseId },
        properties,
        children: firstBatch,
    });

    // 分批 append 剩餘的 blocks
    for (let i = 0; i < remaining.length; i += 100) {
        await notion.blocks.children.append({
            block_id: page.id,
            children: remaining.slice(i, i + 100),
        });
    }

    return { url: page.url, pageId: page.id };
}

/**
 * 解析 markdown 行內格式為 Notion rich_text 陣列
 * 支援 **粗體**、*斜體*、`程式碼`、[連結](url)
 */
function parseInlineMarkdown(text) {
    const richText = [];
    // 順序很重要：先比對 bold（**），再比對 italic（*）
    const pattern = /(\*\*(.+?)\*\*|\*(.+?)\*|`(.+?)`|\[(.+?)\]\((https?:\/\/[^\s)]+)\))/g;

    let lastIndex = 0;
    let match;

    while ((match = pattern.exec(text)) !== null) {
        if (match.index > lastIndex) {
            richText.push({ text: { content: text.slice(lastIndex, match.index) } });
        }

        if (match[2]) {
            // **粗體**
            richText.push({ text: { content: match[2] }, annotations: { bold: true } });
        } else if (match[3]) {
            // *斜體*
            richText.push({ text: { content: match[3] }, annotations: { italic: true } });
        } else if (match[4]) {
            // `程式碼`
            richText.push({ text: { content: match[4] }, annotations: { code: true } });
        } else if (match[5] && match[6]) {
            // [連結](url)
            richText.push({ text: { content: match[5], link: { url: match[6] } } });
        }

        lastIndex = match.index + match[0].length;
    }

    if (lastIndex < text.length) {
        richText.push({ text: { content: text.slice(lastIndex) } });
    }

    // 確保每個 rich_text 內容不超過 2000 字元
    return richText.length > 0
        ? richText.flatMap((rt) => {
              const content = rt.text.content;
              if (content.length <= 2000) return [rt];
              const chunks = [];
              for (let i = 0; i < content.length; i += 2000) {
                  chunks.push({ ...rt, text: { ...rt.text, content: content.slice(i, i + 2000) } });
              }
              return chunks;
          })
        : [{ text: { content: text.slice(0, 2000) } }];
}

/**
 * 將 markdown 文字轉成 Notion blocks
 */
function splitToBlocks(text) {
    const lines = text.split('\n');
    const blocks = [];
    let i = 0;

    while (i < lines.length) {
        const line = lines[i];
        const trimmed = line.trim();

        // 空行跳過
        if (!trimmed) {
            i++;
            continue;
        }

        // --- 分隔線
        if (/^-{3,}$/.test(trimmed)) {
            blocks.push({ type: 'divider', divider: {} });
            i++;
            continue;
        }

        // ### 標題
        if (trimmed.startsWith('### ')) {
            blocks.push({
                type: 'heading_3',
                heading_3: { rich_text: parseInlineMarkdown(trimmed.replace(/^###\s*/, '')) },
            });
            i++;
            continue;
        }
        if (trimmed.startsWith('## ')) {
            blocks.push({
                type: 'heading_2',
                heading_2: { rich_text: parseInlineMarkdown(trimmed.replace(/^##\s*/, '')) },
            });
            i++;
            continue;
        }
        if (trimmed.startsWith('# ')) {
            blocks.push({
                type: 'heading_1',
                heading_1: { rich_text: parseInlineMarkdown(trimmed.replace(/^#\s*/, '')) },
            });
            i++;
            continue;
        }

        // 程式碼區塊（```language ... ```）
        if (trimmed.startsWith('```')) {
            const lang = trimmed.slice(3).trim() || 'plain text';
            const codeLines = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith('```')) {
                codeLines.push(lines[i]);
                i++;
            }
            i++; // 跳過結尾的 ```
            const code = codeLines.join('\n');
            // Notion rich_text 單段最多 2000 字元
            const chunks = [];
            for (let c = 0; c < code.length; c += 2000) {
                chunks.push({ text: { content: code.slice(c, c + 2000) } });
            }
            blocks.push({
                type: 'code',
                code: {
                    rich_text: chunks.length > 0 ? chunks : [{ text: { content: '' } }],
                    language: lang,
                },
            });
            continue;
        }

        // 無序列表（- item 或 * item，但非 ---）
        if (/^[-*]\s/.test(trimmed)) {
            blocks.push({
                type: 'bulleted_list_item',
                bulleted_list_item: { rich_text: parseInlineMarkdown(trimmed.replace(/^[-*]\s*/, '')) },
            });
            i++;
            continue;
        }

        // 有序列表（1. item）
        if (/^\d+\.\s/.test(trimmed)) {
            blocks.push({
                type: 'numbered_list_item',
                numbered_list_item: { rich_text: parseInlineMarkdown(trimmed.replace(/^\d+\.\s*/, '')) },
            });
            i++;
            continue;
        }

        // 表格（| col | col |）
        if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
            const tableRows = [];
            while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
                const row = lines[i].trim();
                // 跳過分隔行 |---|---|
                if (/^\|[\s\-:|]+\|$/.test(row)) {
                    i++;
                    continue;
                }
                const cells = row
                    .split('|')
                    .slice(1, -1)
                    .map((c) => c.trim());
                tableRows.push(cells);
                i++;
            }
            if (tableRows.length > 0) {
                const tableWidth = Math.max(...tableRows.map((r) => r.length));
                blocks.push({
                    type: 'table',
                    table: {
                        table_width: tableWidth,
                        has_column_header: true,
                        has_row_header: false,
                        children: tableRows.map((row) => ({
                            type: 'table_row',
                            table_row: {
                                cells: Array.from({ length: tableWidth }, (_, idx) =>
                                    parseInlineMarkdown(row[idx] || ''),
                                ),
                            },
                        })),
                    },
                });
            }
            continue;
        }

        // 普通段落
        blocks.push({
            type: 'paragraph',
            paragraph: { rich_text: parseInlineMarkdown(trimmed) },
        });
        i++;
    }

    return blocks;
}
