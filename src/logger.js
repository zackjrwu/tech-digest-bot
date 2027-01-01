import pino from 'pino';

const logger = pino({
    level: process.env.LOG_LEVEL || 'info',
    transport:
        process.env.NODE_ENV === 'development' ? { target: 'pino/file', options: { destination: 1 } } : undefined,
    formatters: {
        level(label) {
            return { level: label };
        },
    },
    redact: {
        paths: ['apiKey', 'token', 'password', 'authorization', 'ANTHROPIC_API_KEY', 'TELEGRAM_BOT_TOKEN'],
        censor: '[REDACTED]',
    },
});

export default logger;
