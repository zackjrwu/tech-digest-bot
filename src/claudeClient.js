import Anthropic from '@anthropic-ai/sdk';
import { ANTHROPIC_API_KEY } from './config.js';
import logger from './logger.js';

export const PRIMARY_MODEL = 'claude-sonnet-5-6';
export const FALLBACK_MODEL = 'claude-haiku-5-5';

// 思考也計入輸出費用與 max_tokens；翻譯、摘要、評分用 low 即可
export const OUTPUT_CONFIG = { effort: 'low' };

export const client = new Anthropic({ apiKey: ANTHROPIC_API_KEY, maxRetries: 5 });

function isOverloaded(err) {
    return err.status === 529 || err.error?.error?.type === 'overloaded_error';
}

/**
 * 呼叫 Claude API，主 model 過載時自動降級到 fallback model
 * @returns {{ response, fallback: boolean }}
 */
export async function createWithFallback(params) {
    try {
        const response = await client.messages.create({
            output_config: OUTPUT_CONFIG,
            ...params,
            model: PRIMARY_MODEL,
        });
        return { response, fallback: false };
    } catch (err) {
        if (isOverloaded(err)) {
            logger.warn({ from: PRIMARY_MODEL, to: FALLBACK_MODEL }, '模型過載，切換備用模型');
            const response = await client.messages.create({
                output_config: OUTPUT_CONFIG,
                ...params,
                model: FALLBACK_MODEL,
            });
            return { response, fallback: true };
        }
        throw err;
    }
}
