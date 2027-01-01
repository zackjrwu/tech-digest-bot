import dns from 'node:dns';
import net from 'node:net';

// 文章網址來自外部，抓取前、每次轉址與每次 DNS 解析後都要確認不是內部位址（SSRF 防護）

const MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
const BLOCKED_HOSTNAMES = ['localhost', 'metadata.google.internal'];

const blockedAddresses = new net.BlockList();
for (const [address, prefix] of [
    ['0.0.0.0', 8], // current network
    ['10.0.0.0', 8], // private
    ['100.64.0.0', 10], // carrier-grade NAT
    ['127.0.0.0', 8], // loopback
    ['169.254.0.0', 16], // link-local / cloud metadata
    ['172.16.0.0', 12], // private
    ['192.0.0.0', 24], // IETF protocol assignments
    ['192.168.0.0', 16], // private
    ['198.18.0.0', 15], // benchmarking
    ['224.0.0.0', 4], // multicast
    ['240.0.0.0', 4], // reserved / broadcast
]) {
    blockedAddresses.addSubnet(address, prefix, 'ipv4');
}

// 公開的 IPv6 位址都在 2000::/3，其餘（loopback、unique local、link-local、IPv4-mapped 等）一律阻擋
const publicIPv6 = new net.BlockList();
publicIPv6.addSubnet('2000::', 3, 'ipv6');
// 2000::/3 之內會轉送到 IPv4 的範圍，可能繞回內部位址
const tunneledIPv6 = new net.BlockList();
tunneledIPv6.addSubnet('2001::', 32, 'ipv6'); // Teredo
tunneledIPv6.addSubnet('2002::', 16, 'ipv6'); // 6to4

function isInternalAddress(address) {
    if (net.isIPv4(address)) return blockedAddresses.check(address, 'ipv4');
    return !publicIPv6.check(address, 'ipv6') || tunneledIPv6.check(address, 'ipv6');
}

function blockedError() {
    return Object.assign(new Error('不允許存取內部網路位址'), { code: 'ERR_BLOCKED_ADDRESS' });
}

export function isBlockedAddressError(err) {
    // 轉址時的錯誤會被 axios 與 follow-redirects 包好幾層
    for (let e = err, depth = 0; e && depth < 10; e = e.cause, depth += 1) {
        if (e.code === 'ERR_BLOCKED_ADDRESS') return true;
    }
    return false;
}

/**
 * 檢查網址本身：協議、IP 與已知的內部 hostname
 */
export function validateUrl(url) {
    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        throw new Error(`無效的 URL：${url}`);
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`不支援的協議：${parsed.protocol}`);
    }

    const hostname = parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
    if (net.isIP(hostname) && isInternalAddress(hostname)) throw blockedError();
    if (
        BLOCKED_HOSTNAMES.includes(hostname) ||
        hostname.endsWith('.localhost') ||
        hostname.endsWith('.internal') ||
        hostname.endsWith('.local')
    ) {
        throw blockedError();
    }
}

/**
 * DNS 解析後再檢查一次，連線只會使用檢查過的位址
 */
export function safeLookup(hostname, options, callback) {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) return callback(err);
        if (addresses.some(({ address }) => isInternalAddress(address))) return callback(blockedError());
        callback(null, addresses);
    });
}

// 抓取外部網址時套用的 axios 設定
export const safeRequestOptions = {
    proxy: false,
    maxRedirects: 5,
    maxContentLength: MAX_RESPONSE_BYTES,
    lookup: safeLookup,
    beforeRedirect: (options) => validateUrl(options.href),
};
