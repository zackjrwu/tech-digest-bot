import { describe, it, expect } from 'vitest';
import { friendlyError } from '../src/errorMap.js';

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
});
