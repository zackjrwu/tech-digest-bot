import { describe, it, expect, beforeEach, vi } from 'vitest';

// 每次測試重新載入模組，避免狀態殘留
let rateLimit;

beforeEach(async () => {
    vi.resetModules();
    rateLimit = await import('../src/telegram/rateLimit.js');
});

describe('checkDigestLimit', () => {
    it('初始允許呼叫', () => {
        const { allowed, remaining } = rateLimit.checkDigestLimit();
        expect(allowed).toBe(true);
        expect(remaining).toBe(3);
    });

    it('記錄後 remaining 減少', () => {
        rateLimit.recordDigest();
        const { allowed, remaining } = rateLimit.checkDigestLimit();
        expect(allowed).toBe(true);
        expect(remaining).toBe(2);
    });

    it('超過 3 次被拒絕', () => {
        rateLimit.recordDigest();
        rateLimit.recordDigest();
        rateLimit.recordDigest();
        const { allowed, remaining } = rateLimit.checkDigestLimit();
        expect(allowed).toBe(false);
        expect(remaining).toBe(0);
    });
});

describe('checkTranslateLimit', () => {
    it('初始允許 20 篇', () => {
        const { allowed, remaining } = rateLimit.checkTranslateLimit(1);
        expect(allowed).toBe(true);
        expect(remaining).toBe(20);
    });

    it('記錄成功後 remaining 減少', () => {
        rateLimit.recordTranslateSuccess(5);
        const { allowed, remaining } = rateLimit.checkTranslateLimit(1);
        expect(allowed).toBe(true);
        expect(remaining).toBe(15);
    });

    it('超過 20 篇被拒絕', () => {
        rateLimit.recordTranslateSuccess(20);
        const { allowed } = rateLimit.checkTranslateLimit(1);
        expect(allowed).toBe(false);
    });

    it('檢查時考慮要翻譯的篇數', () => {
        rateLimit.recordTranslateSuccess(18);
        expect(rateLimit.checkTranslateLimit(2).allowed).toBe(true);
        expect(rateLimit.checkTranslateLimit(3).allowed).toBe(false);
    });
});
