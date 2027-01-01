import { describe, it, expect } from 'vitest';
import { cosineSimilarity } from '../src/embedding.js';

describe('cosineSimilarity', () => {
    it('相同向量相似度為 1', () => {
        const v = [0.6, 0.8, 0]; // 已正規化 (長度 = 1)
        expect(cosineSimilarity(v, v)).toBeCloseTo(1, 5);
    });

    it('正交向量相似度為 0', () => {
        expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBe(0);
    });

    it('相反向量相似度為 -1', () => {
        expect(cosineSimilarity([1, 0, 0], [-1, 0, 0])).toBe(-1);
    });

    it('長度不一致回傳 0', () => {
        expect(cosineSimilarity([1, 0], [1, 0, 0])).toBe(0);
    });

    it('null 輸入回傳 0', () => {
        expect(cosineSimilarity(null, [1, 0])).toBe(0);
        expect(cosineSimilarity([1, 0], null)).toBe(0);
    });
});
