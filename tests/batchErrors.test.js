import { beforeEach, describe, expect, it, vi } from 'vitest';

const sent = [];
const get = vi.fn();
const noCredit = {
    type: 'errored',
    error: { type: 'error', error: { type: 'invalid_request_error', message: 'Your credit balance is too low' } },
};
const succeeded = {
    type: 'succeeded',
    message: {
        content: [
            { type: 'thinking', thinking: '' },
            { type: 'text', text: 'ok' },
        ],
        usage: {},
    },
};
const refused = { type: 'succeeded', message: { stop_reason: 'refusal', content: [], usage: {} } };
const respond = (results) =>
    get.mockResolvedValue({
        data: Object.entries(results)
            .map(([id, result]) => JSON.stringify({ custom_id: id, result }))
            .join('\n'),
    });

vi.mock('axios', () => ({ default: { get } }));
vi.mock('../src/claudeClient.js', () => ({
    PRIMARY_MODEL: 'test',
    OUTPUT_CONFIG: { effort: 'low' },
    createWithFallback: vi.fn(),
    client: {
        messages: {
            batches: {
                create: async () => ({ id: 'b' }),
                retrieve: async () => ({ processing_status: 'ended' }),
            },
        },
    },
}));
vi.mock('../src/telegram/api.js', () => ({
    sendMessage: vi.fn(async (_chatId, text) => void sent.push(text)),
    sendPlainMessage: vi.fn(async (_chatId, text) => void sent.push(text)),
    escapeMarkdown: (text) => text,
}));
vi.mock('../src/db/index.js', () => ({ logEvent: vi.fn(async () => {}) }));
vi.mock('../src/notion.js', () => ({
    saveToNotion: vi.fn(async () => ({ url: 'https://notion.test/p', pageId: 'p' })),
}));
vi.mock('../src/summarizer.js', () => ({
    getLastDigestArticles: () => ({
        1: { title: 'A', url: 'https://a.test/1' },
        2: { title: 'B', url: 'https://b.test/2' },
    }),
}));

const { setTranslateMode, translateArticle, translateBatchMultiple } = await import('../src/articleFetcher.js');

describe('batch 單篇失敗', () => {
    beforeEach(() => {
        sent.length = 0;
        get.mockReset();
        setTranslateMode('batch');
    });

    it('單篇翻譯帶出 Claude 的錯誤，且不重試', async () => {
        respond({ x: noCredit });
        await expect(translateArticle('t', 'c')).rejects.toThrow('credit balance is too low');
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('Claude 拒絕時說明原因，且不重試', async () => {
        respond({ x: refused });
        await expect(translateArticle('t', 'c')).rejects.toThrow('拒絕處理');
        expect(get).toHaveBeenCalledTimes(1);
    });

    it('batch 回覆以 thinking 開頭時仍取得譯文', async () => {
        respond({ x: succeeded });
        expect((await translateArticle('t', 'c')).text).toBe('ok');
    });

    it('多篇翻譯只標記失敗的那篇', async () => {
        respond({ 1: noCredit, 2: succeeded });
        const { results, errors } = await translateBatchMultiple([
            { id: '1', title: 't', content: 'c' },
            { id: '2', title: 't', content: 'c' },
        ]);
        expect([...results]).toEqual([
            ['1', null],
            ['2', 'ok'],
        ]);
        expect([...errors]).toEqual([['1', 'Your credit balance is too low']]);
    });
});

describe('batch 額度不足的通知', () => {
    it('只有失敗的那篇提醒加值，另一篇照常儲存', async () => {
        sent.length = 0;
        vi.resetModules();
        const html = `<html><head><title>t</title></head><body><article><p>${'word '.repeat(300)}</p></article></body></html>`;
        get.mockImplementation(async (url) =>
            url.includes('api.anthropic.com')
                ? {
                      data: [
                          { custom_id: '1', result: noCredit },
                          { custom_id: '2', result: succeeded },
                      ]
                          .map((r) => JSON.stringify(r))
                          .join('\n'),
                  }
                : { data: html },
        );
        const fetcher = await import('../src/articleFetcher.js');
        fetcher.setTranslateMode('batch');
        const { handleArticleRequest } = await import('../src/telegram/articles.js');
        await handleArticleRequest('1', [1, 2]);
        expect(sent.find((m) => m.startsWith('❌ 1.'))).toContain('💳 Claude 額度用完了');
        expect(sent.some((m) => m.startsWith('✅ 2.'))).toBe(true);
    });
});
