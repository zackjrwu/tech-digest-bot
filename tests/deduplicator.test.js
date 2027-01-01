import { describe, it, expect } from 'vitest';
import { findClusterDuplicates, findHistoryDuplicates, isBetter } from '../src/deduplicator.js';

// 用已正規化的 3 維向量做測試(cosineSimilarity 等同點積)
const V_A = [1, 0, 0];
const V_A_CLOSE = [0.99, 0.14, 0]; // ≈0.99 相似度
const V_B = [0, 1, 0]; // 與 A 正交
const V_B_CLOSE = [0.14, 0.99, 0]; // 接近 B

describe('findClusterDuplicates', () => {
    it('相似向量被配對為重複', () => {
        const articles = [{ title: 'A1' }, { title: 'A2' }, { title: 'B' }];
        const embeddings = [V_A, V_A_CLOSE, V_B];
        const pairs = findClusterDuplicates(articles, embeddings, 0.75);
        expect(pairs).toHaveLength(1);
        expect(pairs[0]).toMatchObject({ keptIndex: 0, droppedIndex: 1 });
        expect(pairs[0].similarity).toBeGreaterThan(0.9);
    });

    it('正交向量不配對', () => {
        const pairs = findClusterDuplicates([{ title: 'A' }, { title: 'B' }], [V_A, V_B], 0.75);
        expect(pairs).toHaveLength(0);
    });

    it('先出現的保留,後出現的被丟棄', () => {
        const articles = [{ title: 'A' }, { title: 'A_copy1' }, { title: 'A_copy2' }];
        const pairs = findClusterDuplicates(articles, [V_A, V_A, V_A], 0.75);
        // index 0 保留,1 和 2 都被標為 dropped;1 和 2 之間不會互相配對
        expect(pairs.map((p) => p.droppedIndex).sort()).toEqual([1, 2]);
        expect(pairs.every((p) => p.keptIndex === 0)).toBe(true);
    });

    it('null embedding 跳過', () => {
        const pairs = findClusterDuplicates([{}, {}, {}], [V_A, null, V_A], 0.75);
        expect(pairs).toHaveLength(1);
        expect(pairs[0]).toMatchObject({ keptIndex: 0, droppedIndex: 2 });
    });

    it('閾值以下不配對', () => {
        // V_A 和 V_B_CLOSE 相似度 = 0.14,低於 0.75
        const pairs = findClusterDuplicates([{}, {}], [V_A, V_B_CLOSE], 0.75);
        expect(pairs).toHaveLength(0);
    });

    it('保留策略:高 tier 的 source 勝過低 tier 的 source(即使是後出現的)', () => {
        // HN 先出現(tier 5),The Verge 後出現(tier 2);The Verge 應被保留
        const articles = [
            { source: 'Hacker News', title: 'HN title' },
            { source: 'The Verge', title: 'Verge title', summary: 'full summary' },
        ];
        const pairs = findClusterDuplicates(articles, [V_A, V_A_CLOSE], 0.75);
        expect(pairs).toHaveLength(1);
        expect(pairs[0]).toMatchObject({ keptIndex: 1, droppedIndex: 0 });
    });

    it('保留策略:同 tier 時,summary 較長的勝出', () => {
        const articles = [
            { source: 'The Verge', title: 'A', summary: 'short' },
            { source: 'TechCrunch', title: 'B', summary: 'this is a much longer summary' },
        ];
        const pairs = findClusterDuplicates(articles, [V_A, V_A_CLOSE], 0.75);
        expect(pairs[0]).toMatchObject({ keptIndex: 1, droppedIndex: 0 });
    });

    it('保留策略:tier 與 summary 皆相同時,留先出現的', () => {
        const articles = [
            { source: 'The Verge', title: 'A' },
            { source: 'TechCrunch', title: 'B' },
        ];
        const pairs = findClusterDuplicates(articles, [V_A, V_A_CLOSE], 0.75);
        expect(pairs[0]).toMatchObject({ keptIndex: 0, droppedIndex: 1 });
    });
});

describe('isBetter', () => {
    it('tier 較小的勝', () => {
        expect(isBetter({ source: 'The Verge' }, { source: 'Hacker News' })).toBe(true);
        expect(isBetter({ source: 'Hacker News' }, { source: 'The Verge' })).toBe(false);
    });

    it('tier 相同時 summary 較長的勝', () => {
        expect(isBetter({ source: 'The Verge', summary: 'longer text' }, { source: 'TechCrunch', summary: 'x' })).toBe(
            true,
        );
    });

    it('未知 source 視為最低 tier', () => {
        expect(isBetter({ source: 'The Verge' }, { source: 'Unknown Source' })).toBe(true);
    });

    it('平手回傳 false(由呼叫端保留先出現的)', () => {
        expect(isBetter({ source: 'The Verge' }, { source: 'TechCrunch' })).toBe(false);
    });
});

describe('findHistoryDuplicates', () => {
    it('候選文章匹配到歷史文章', () => {
        const articles = [{ title: '新的 Apple 文章' }];
        const embeddings = [V_A];
        const history = [
            { url: 'https://old.com/1', embedding: V_A_CLOSE, createdAt: new Date('2026-04-15') },
            { url: 'https://old.com/2', embedding: V_B, createdAt: new Date('2026-04-14') },
        ];
        const pairs = findHistoryDuplicates(articles, embeddings, history, 0.75);
        expect(pairs).toHaveLength(1);
        expect(pairs[0].matchedUrl).toBe('https://old.com/1');
        expect(pairs[0].similarity).toBeGreaterThan(0.9);
    });

    it('每篇候選最多配對一個(最高相似度)', () => {
        const history = [
            { url: 'https://old.com/1', embedding: V_A_CLOSE }, // 相似度 ~0.99
            { url: 'https://old.com/2', embedding: V_A }, // 相似度 1.0
        ];
        const pairs = findHistoryDuplicates([{}], [V_A], history, 0.75);
        expect(pairs).toHaveLength(1);
        expect(pairs[0].matchedUrl).toBe('https://old.com/2');
    });

    it('歷史為空時不配對', () => {
        expect(findHistoryDuplicates([{}], [V_A], [], 0.75)).toEqual([]);
    });

    it('null embedding 都被跳過', () => {
        const history = [{ url: 'x', embedding: null }];
        expect(findHistoryDuplicates([{}], [null], history, 0.75)).toEqual([]);
    });
});
