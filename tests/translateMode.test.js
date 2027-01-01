import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent = [];
const translate = vi.fn();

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

async function loadWithMode(mode) {
    vi.resetModules();
    vi.stubEnv('TRANSLATE_MODE', mode);
    vi.stubEnv('ANTHROPIC_API_KEY', 'test');
    return import('../src/articleFetcher.js');
}

describe('TRANSLATE_MODE', () => {
    afterEach(() => vi.unstubAllEnvs());

    it('未設定時是 realtime，設定後以它啟動', async () => {
        expect((await loadWithMode('')).getTranslateMode()).toBe('realtime');
        expect((await loadWithMode('Batch')).getTranslateMode()).toBe('batch');
    });
});

describe('realtime 翻譯進度', () => {
    let handleArticleRequest;

    beforeEach(async () => {
        sent.length = 0;
        translate.mockReset();
        vi.resetModules();
        vi.doMock('../src/articleFetcher.js', () => ({
            fetchArticleContent: async () => ({ title: 't', content: 'c' }),
            getTranslateMode: () => 'realtime',
            translateArticle: translate,
            translateBatchMultiple: vi.fn(),
        }));
        ({ handleArticleRequest } = await import('../src/telegram/articles.js'));
    });
    afterEach(() => vi.doUnmock('../src/articleFetcher.js'));

    it('多篇時每篇開始前先通知', async () => {
        translate.mockResolvedValue({ text: 'ok', inputTokens: 1, outputTokens: 1 });
        await handleArticleRequest('1', [1, 2]);
        expect(sent.map((m) => m.split('\n')[0])).toEqual([
            '⏳ 正在處理 2 篇文章...',
            '🔄 正在翻譯第 1 篇（共 2 篇）...',
            '✅ 1. A',
            '🔄 正在翻譯第 2 篇（共 2 篇）...',
            '✅ 2. B',
        ]);
    });

    it('單篇不重複通知，額度不足時說明原因', async () => {
        translate.mockRejectedValue(new Error('400 Your credit balance is too low to access the Anthropic API.'));
        await handleArticleRequest('1', [1]);
        expect(sent).toHaveLength(2);
        expect(sent[1]).toContain('翻譯失敗：💳 Claude 額度用完了');
    });
});
