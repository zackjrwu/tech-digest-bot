// 記憶體速率限制（單用戶，重啟歸零）
// digest: 每小時最多 3 次
// translate: 每小時最多 20 篇（只計成功）

const limits = {
    digest: { max: 3, windowMs: 60 * 60 * 1000, timestamps: [] },
    translate: { max: 20, windowMs: 60 * 60 * 1000, count: 0, windowStart: Date.now() },
};

function cleanWindow(bucket) {
    const cutoff = Date.now() - bucket.windowMs;
    bucket.timestamps = bucket.timestamps.filter((t) => t > cutoff);
}

/**
 * 檢查 /digest 是否超過限制
 * @returns {{ allowed: boolean, remaining: number }}
 */
export function checkDigestLimit() {
    const bucket = limits.digest;
    cleanWindow(bucket);
    return {
        allowed: bucket.timestamps.length < bucket.max,
        remaining: Math.max(0, bucket.max - bucket.timestamps.length),
    };
}

/**
 * 記錄一次 /digest 使用（不論成功或失敗都計入）
 */
export function recordDigest() {
    limits.digest.timestamps.push(Date.now());
}

/**
 * 檢查翻譯是否超過限制
 * @param {number} count - 這次要翻譯的篇數
 * @returns {{ allowed: boolean, remaining: number }}
 */
export function checkTranslateLimit(count = 1) {
    const bucket = limits.translate;
    // 重置過期的窗口
    if (Date.now() - bucket.windowStart > bucket.windowMs) {
        bucket.count = 0;
        bucket.windowStart = Date.now();
    }
    return {
        allowed: bucket.count + count <= bucket.max,
        remaining: Math.max(0, bucket.max - bucket.count),
    };
}

/**
 * 記錄成功翻譯的篇數（失敗不計入，讓使用者可以重試）
 * @param {number} count - 成功翻譯的篇數
 */
export function recordTranslateSuccess(count = 1) {
    const bucket = limits.translate;
    if (Date.now() - bucket.windowStart > bucket.windowMs) {
        bucket.count = 0;
        bucket.windowStart = Date.now();
    }
    bucket.count += count;
}
