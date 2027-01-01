import cron from 'node-cron';
import { runDigest } from './digest.js';
import { runHealthCheck } from './healthCheck.js';
import logger from './logger.js';

export function startScheduler() {
    // 每天早上 8:00 (台灣時間)
    cron.schedule('0 8 * * *', () => runDigest('morning'), {
        timezone: 'Asia/Taipei',
    });

    // 每天晚上 8:00 (台灣時間)
    cron.schedule('0 20 * * *', () => runDigest('evening'), {
        timezone: 'Asia/Taipei',
    });

    // 每週日 09:00 (台灣時間) 健康檢查
    cron.schedule('0 9 * * 0', () => runHealthCheck().catch((err) => logger.error(err, '每週健康檢查失敗')), {
        timezone: 'Asia/Taipei',
    });

    logger.info('排程已啟動 — 早上 08:00 & 晚上 20:00 (台灣時間)，健康檢查每週日 09:00');
}
