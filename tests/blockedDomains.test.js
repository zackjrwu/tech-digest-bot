import { describe, it, expect } from 'vitest';
import { isBlockedUrl } from '../src/blockedDomains.js';

describe('isBlockedUrl', () => {
    it('阻擋 cnn.com', () => {
        expect(isBlockedUrl('https://cnn.com/article/123')).toBe(true);
    });

    it('阻擋 edition.cnn.com', () => {
        expect(isBlockedUrl('https://edition.cnn.com/2026/03/news')).toBe(true);
    });

    it('阻擋 www.cnn.com', () => {
        expect(isBlockedUrl('https://www.cnn.com/article')).toBe(true);
    });

    it('不阻擋正常網站', () => {
        expect(isBlockedUrl('https://techcrunch.com/article')).toBe(false);
    });

    it('不阻擋包含 cnn 的其他網站', () => {
        expect(isBlockedUrl('https://notcnn.com/article')).toBe(false);
    });

    it('無效 URL 視同封鎖回傳 true', () => {
        expect(isBlockedUrl('not-a-url')).toBe(true);
    });
});
