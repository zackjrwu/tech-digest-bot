import { describe, it, expect } from 'vitest';
import { parseArticleNumbers } from '../src/telegram/articles.js';

describe('parseArticleNumbers', () => {
    it('解析空白分隔的數字', () => {
        expect(parseArticleNumbers('1 3 7')).toEqual([1, 3, 7]);
    });

    it('解析逗號分隔', () => {
        expect(parseArticleNumbers('1,3,7')).toEqual([1, 3, 7]);
    });

    it('解析中文頓號分隔', () => {
        expect(parseArticleNumbers('1、3、7')).toEqual([1, 3, 7]);
    });

    it('去除重複', () => {
        expect(parseArticleNumbers('1 1 3 3')).toEqual([1, 3]);
    });

    it('過濾超出範圍的數字 (1-10)', () => {
        expect(parseArticleNumbers('0 1 10 11')).toEqual([1, 10]);
    });

    it('非數字輸入回傳空陣列', () => {
        expect(parseArticleNumbers('abc')).toEqual([]);
    });

    it('空字串回傳空陣列', () => {
        expect(parseArticleNumbers('')).toEqual([]);
    });

    it('混合格式', () => {
        expect(parseArticleNumbers('第1篇和第3篇')).toEqual([1, 3]);
    });
});
