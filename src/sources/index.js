import Parser from 'rss-parser';
import axios from 'axios';
import { JSDOM } from 'jsdom';
import logger from '../logger.js';

const USER_AGENT = 'tech-digest-bot/1.0 (RSS reader; +https://github.com/zackjrwu/tech-digest-bot)';
const parser = new Parser({ timeout: 15000, headers: { 'User-Agent': USER_AGENT } });

// Hacker News — 篩 score >= 100
export async function fetchHackerNews() {
    const { data: topIds } = await axios.get('https://hacker-news.firebaseio.com/v0/topstories.json');
    const top50 = topIds.slice(0, 50);

    const items = await Promise.all(
        top50.map((id) => axios.get(`https://hacker-news.firebaseio.com/v0/item/${id}.json`).then((r) => r.data)),
    );

    return items
        .filter((item) => item && item.score >= 100 && item.url && item.title)
        .slice(0, 10)
        .map((item) => ({
            source: 'Hacker News',
            title: item.title,
            url: item.url,
            score: item.score,
        }));
}

// RSS 通用抓取
async function fetchRSS(feedUrl, sourceName, limit = 8) {
    const feed = await parser.parseURL(feedUrl);
    return feed.items.slice(0, limit).map((item) => ({
        source: sourceName,
        title: item.title,
        url: item.link,
        summary: item.contentSnippet?.slice(0, 300) || '',
    }));
}

export async function fetchTheVerge() {
    return fetchRSS('https://www.theverge.com/rss/index.xml', 'The Verge');
}

export async function fetchMITTechReview() {
    return fetchRSS('https://www.technologyreview.com/stories.rss', 'MIT Technology Review');
}

export async function fetchSmashingMagazine() {
    return fetchRSS('https://www.smashingmagazine.com/feed/', 'Smashing Magazine');
}

export async function fetchDevTo() {
    return fetchRSS('https://dev.to/feed', 'Dev.to');
}

export async function fetchTechCrunch() {
    return fetchRSS('https://techcrunch.com/feed/', 'TechCrunch');
}

// GitHub Trending 沒有官方 API，直接解析頁面
export function parseGitHubTrending(html, limit = 5) {
    const text = (el) => el?.textContent.replace(/\s+/g, ' ').trim() || '';
    const { document } = new JSDOM(html).window;
    return [...document.querySelectorAll('article')]
        .map((row) => {
            const path = row.querySelector('h2 a')?.getAttribute('href') || '';
            if (!/^\/[\w.-]+\/[\w.-]+$/.test(path)) return null;
            const stars = text(row.querySelector('a[href$="/stargazers"]'));
            const today = text(row).match(/([\d,]+) stars? today/)?.[1];
            return {
                source: 'GitHub Trending',
                title: `${path.slice(1)} — ${text(row.querySelector('p')) || 'No description'}`,
                url: `https://github.com${path}`,
                summary: `⭐ ${stars} stars${today ? ` | +${today} today` : ''}`,
            };
        })
        .filter(Boolean)
        .slice(0, limit);
}

export async function fetchGitHubTrending() {
    const { data } = await axios.get('https://github.com/trending/javascript', {
        headers: { 'User-Agent': USER_AGENT },
        timeout: 15000,
    });
    return parseGitHubTrending(data);
}

export async function fetch9to5Google() {
    return fetchRSS('https://9to5google.com/feed/', '9to5Google');
}

export async function fetch9to5Mac() {
    return fetchRSS('https://9to5mac.com/feed/', '9to5Mac');
}

export async function fetchEngadget() {
    return fetchRSS('https://www.engadget.com/rss.xml', 'Engadget');
}

// 抓所有來源並合併
export async function fetchAllSources() {
    const fetchers = {
        'Hacker News': fetchHackerNews,
        'The Verge': fetchTheVerge,
        'MIT Technology Review': fetchMITTechReview,
        'Smashing Magazine': fetchSmashingMagazine,
        'Dev.to': fetchDevTo,
        TechCrunch: fetchTechCrunch,
        'GitHub Trending': fetchGitHubTrending,
        '9to5Google': fetch9to5Google,
        '9to5Mac': fetch9to5Mac,
        Engadget: fetchEngadget,
    };
    const names = Object.keys(fetchers);
    const results = await Promise.allSettled(names.map((name) => fetchers[name]()));

    // 單一來源失敗不影響其他來源，但要留下紀錄，否則壞了也不會有人發現
    const articles = [];
    results.forEach((result, i) => {
        if (result.status === 'rejected') {
            logger.warn({ source: names[i], err: result.reason?.message }, '文章來源抓取失敗');
        } else if (result.value.length === 0) {
            logger.warn({ source: names[i] }, '文章來源沒有任何文章');
        } else {
            articles.push(...result.value);
        }
    });

    const seen = new Set();
    return articles.filter((a) => {
        if (!a.url || seen.has(a.url)) return false;
        try {
            const parsed = new URL(a.url);
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
        } catch {
            return false;
        }
        seen.add(a.url);
        return true;
    });
}
