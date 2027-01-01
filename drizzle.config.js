import 'dotenv/config';

const url = process.env.DATABASE_URL || '';
// Railway 公網連線需要 SSL,但使用自簽憑證
const needsSsl = url.includes('rlwy.net') || url.includes('railway.app');

export default {
    schema: './src/db/schema.js',
    out: './drizzle',
    dialect: 'postgresql',
    dbCredentials: {
        url,
        ssl: needsSsl ? { rejectUnauthorized: false } : false,
    },
};
