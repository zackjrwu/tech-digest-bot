import http from 'node:http';
import axios from 'axios';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { isBlockedAddressError, safeRequestOptions, validateUrl } from '../src/safeUrl.js';

describe('validateUrl', () => {
    it('允許正常的 https URL', () => {
        expect(() => validateUrl('https://techcrunch.com/article')).not.toThrow();
    });

    it('允許 http URL', () => {
        expect(() => validateUrl('http://example.com')).not.toThrow();
    });

    it('阻擋 file:// 協議', () => {
        expect(() => validateUrl('file:///etc/passwd')).toThrow('不支援的協議');
    });

    it('阻擋 ftp:// 協議', () => {
        expect(() => validateUrl('ftp://internal/file')).toThrow('不支援的協議');
    });

    it('阻擋 127.0.0.1 (loopback)', () => {
        expect(() => validateUrl('http://127.0.0.1')).toThrow('內部網路');
    });

    it('阻擋 10.x.x.x (Class A)', () => {
        expect(() => validateUrl('http://10.0.0.1')).toThrow('內部網路');
    });

    it('阻擋 192.168.x.x (Class C)', () => {
        expect(() => validateUrl('http://192.168.1.1')).toThrow('內部網路');
    });

    it('阻擋 172.16.x.x (Class B)', () => {
        expect(() => validateUrl('http://172.16.0.1')).toThrow('內部網路');
    });

    it('阻擋 169.254.x.x (link-local / cloud metadata)', () => {
        expect(() => validateUrl('http://169.254.169.254')).toThrow('內部網路');
    });

    it('阻擋 localhost', () => {
        expect(() => validateUrl('http://localhost:3000')).toThrow('內部網路');
    });

    it('阻擋 *.internal', () => {
        expect(() => validateUrl('http://postgres.railway.internal:5432')).toThrow('內部網路');
    });

    it('阻擋 metadata.google.internal', () => {
        expect(() => validateUrl('http://metadata.google.internal')).toThrow('內部網路');
    });

    it('無效 URL 拋出錯誤', () => {
        expect(() => validateUrl('not-a-url')).toThrow('無效的 URL');
    });

    it.each([
        'http://2130706433', // 127.0.0.1 的十進位寫法
        'http://0x7f.1',
        'http://100.64.0.1',
        'http://[::1]',
        'http://[::ffff:127.0.0.1]',
        'http://[fd00::1]',
        'http://[fe80::1]',
        'http://[2002:7f00:1::]',
        'http://localhost.',
    ])('阻擋 %s', (url) => {
        expect(() => validateUrl(url)).toThrow('內部網路');
    });

    it.each(['http://8.8.8.8', 'http://[2606:4700::1111]'])('允許公開位址 %s', (url) => {
        expect(() => validateUrl(url)).not.toThrow();
    });
});

describe('safeRequestOptions', () => {
    let server;
    let port;
    let secretHits = 0;
    // 讓第一個請求能連到本機的測試伺服器，模擬一個公開網站
    const publicSite = (hostname, options, callback) => callback(null, [{ address: '127.0.0.1', family: 4 }]);

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            if (req.url === '/article') return res.end('ok');
            if (req.url === '/redirect')
                return res.writeHead(302, { Location: `http://127.0.0.1:${port}/secret` }).end();
            secretHits += 1;
            res.end('secret');
        });
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        port = server.address().port;
    });
    afterAll(() => server.close());

    it('可以抓取一般網站', async () => {
        const { data } = await axios.get(`http://site.test:${port}/article`, {
            ...safeRequestOptions,
            lookup: publicSite,
        });
        expect(data).toBe('ok');
    });

    it('阻擋轉址到內部位址，且不會送出請求', async () => {
        const err = await axios
            .get(`http://site.test:${port}/redirect`, { ...safeRequestOptions, lookup: publicSite })
            .catch((e) => e);
        expect(isBlockedAddressError(err)).toBe(true);
        expect(secretHits).toBe(0);
    });

    it('阻擋解析到內部位址的網域', async () => {
        // localhost 直接交給 axios，略過 validateUrl，只測 DNS 解析後的檢查
        const err = await axios.get(`http://localhost:${port}/secret`, safeRequestOptions).catch((e) => e);
        expect(isBlockedAddressError(err)).toBe(true);
        expect(secretHits).toBe(0);
    });
});
