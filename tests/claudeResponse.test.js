import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getResponseText } from '../src/claudeResponse.js';

const create = vi.fn();
vi.mock('@anthropic-ai/sdk', () => ({
    default: class {
        messages = { create };
    },
}));

const thinking = { type: 'thinking', thinking: '', signature: 's' };
const reply = (text) => ({ stop_reason: 'end_turn', content: [thinking, { type: 'text', text }], usage: {} });

const { createWithFallback, PRIMARY_MODEL, FALLBACK_MODEL } = await import('../src/claudeClient.js');
const { setTranslateMode, translateArticle } = await import('../src/articleFetcher.js');
const { scoreArticles } = await import('../src/scorer.js');
const { selectAndSummarize } = await import('../src/summarizer.js');

describe('getResponseText', () => {
    it('略過 thinking，只取文字', () => {
        expect(getResponseText(reply('譯文'))).toBe('譯文');
    });

    it('拒絕回答時不採用已產生的部分內容', () => {
        expect(() => getResponseText({ ...reply('一半'), stop_reason: 'refusal' })).toThrow('拒絕處理');
    });

    it('沒有文字時說明原因', () => {
        expect(() => getResponseText({ stop_reason: 'max_tokens', content: [thinking] })).toThrow('長度上限');
        expect(() => getResponseText({ stop_reason: 'end_turn', content: [] })).toThrow('空內容');
    });
});

describe('回覆以 thinking 開頭時各功能仍可運作', () => {
    beforeEach(() => create.mockReset());

    it('即時翻譯', async () => {
        setTranslateMode('realtime');
        create.mockResolvedValue(reply('譯文'));
        expect((await translateArticle('t', 'c')).text).toBe('譯文');
    });

    it('評分', async () => {
        create.mockResolvedValue(reply('[{"index": 0, "score": 8}]'));
        expect((await scoreArticles([{ title: 'a' }]))[0].qualityScore).toBe(8);
    });

    it('策展', async () => {
        create.mockResolvedValue(reply('💬 結尾'));
        expect((await selectAndSummarize([])).text).toBe('💬 結尾');
    });

    it('主模型過載時改用備用模型，兩者都用 low effort', async () => {
        create.mockRejectedValueOnce(Object.assign(new Error('overloaded'), { status: 529 }));
        create.mockResolvedValueOnce(reply('ok'));
        expect((await createWithFallback({ max_tokens: 1, messages: [] })).fallback).toBe(true);
        expect(create.mock.calls.map(([p]) => [p.model, p.output_config.effort])).toEqual([
            [PRIMARY_MODEL, 'low'],
            [FALLBACK_MODEL, 'low'],
        ]);
    });
});
