import axios from 'axios';
import { TELEGRAM_BOT_TOKEN } from '../config.js';

const TELEGRAM_API = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}`;

/**
 * 跳脫 Telegram Markdown 特殊字元，避免外部內容（如文章標題）破壞訊息格式
 */
export function escapeMarkdown(text) {
    return text.replace(/([*_`[\]])/g, '\\$1');
}

export async function sendMessage(chatId, text) {
    await axios.post(`${TELEGRAM_API}/sendMessage`, {
        chat_id: chatId,
        text,
        parse_mode: 'Markdown',
        disable_web_page_preview: false,
    });
}

export async function sendPlainMessage(chatId, text) {
    await axios.post(`${TELEGRAM_API}/sendMessage`, {
        chat_id: chatId,
        text,
        disable_web_page_preview: false,
    });
}

export { TELEGRAM_API };
