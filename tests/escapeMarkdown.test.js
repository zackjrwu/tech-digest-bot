import { describe, it, expect } from 'vitest';
import { escapeMarkdown } from '../src/telegram/api.js';

describe('escapeMarkdown', () => {
    it('跳脫星號', () => {
        expect(escapeMarkdown("What's *New*")).toBe("What's \\*New\\*");
    });

    it('跳脫底線', () => {
        expect(escapeMarkdown('React_Native')).toBe('React\\_Native');
    });

    it('跳脫方括號', () => {
        expect(escapeMarkdown('[2026]')).toBe('\\[2026\\]');
    });

    it('跳脫反引號', () => {
        expect(escapeMarkdown('Use `code` here')).toBe('Use \\`code\\` here');
    });

    it('混合特殊字元', () => {
        expect(escapeMarkdown('*Bold* and _italic_ [link]')).toBe('\\*Bold\\* and \\_italic\\_ \\[link\\]');
    });

    it('無特殊字元不變', () => {
        expect(escapeMarkdown('Normal title 123')).toBe('Normal title 123');
    });

    it('空字串', () => {
        expect(escapeMarkdown('')).toBe('');
    });
});
