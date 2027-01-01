import { describe, it, expect } from 'vitest';
import { friendlyError, translateErrorReason } from '../src/errorMap.js';

describe('friendlyError', () => {
    it('529 overloaded 回傳忙碌訊息', () => {
        expect(friendlyError({ status: 529 })).toContain('伺服器忙碌');
    });

    it('429 rate limit 回傳頻繁訊息', () => {
        expect(friendlyError({ status: 429 })).toContain('請求過於頻繁');
    });

    it('401 auth 回傳金鑰訊息', () => {
        expect(friendlyError({ status: 401 })).toContain('金鑰無效');
    });

    it('ECONNABORTED 回傳逾時訊息', () => {
        expect(friendlyError({ code: 'ECONNABORTED' })).toContain('逾時');
    });

    it('ENOTFOUND 回傳網路異常訊息', () => {
        expect(friendlyError({ code: 'ENOTFOUND' })).toContain('網路連線異常');
    });

    it('未知錯誤回傳通用訊息', () => {
        expect(friendlyError({ status: 500 })).toContain('未預期的錯誤');
    });

    it('message 包含 overloaded 也匹配', () => {
        expect(friendlyError({ message: 'server overloaded' })).toContain('伺服器忙碌');
    });

    it('額度不足時提醒加值', () => {
        const err = { status: 400, message: '400 {"error":{"message":"Your credit balance is too low to access"}}' };
        expect(friendlyError(err)).toContain('額度用完');
        expect(translateErrorReason(err)).toContain('額度用完');
    });

    it('其他翻譯錯誤保留原始訊息', () => {
        expect(translateErrorReason(new Error('空內容'))).toBe('空內容');
    });
});
