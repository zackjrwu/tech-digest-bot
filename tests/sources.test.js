import { describe, it, expect } from 'vitest';
import { parseGitHubTrending } from '../src/sources/index.js';

const row = (path, description) => `<article>
  <h2><a href="${path}"><span>owner /</span> name</a></h2>
  ${description ? `<p> ${description} </p>` : ''}
  <a href="${path}/stargazers"> 1,234</a>
  <span>56 stars today</span>
</article>`;

describe('parseGitHubTrending', () => {
    it('取出專案、說明與星星數', () => {
        expect(parseGitHubTrending(row('/acme/tool', 'A small\n tool'))).toEqual([
            {
                source: 'GitHub Trending',
                title: 'acme/tool — A small tool',
                url: 'https://github.com/acme/tool',
                summary: '⭐ 1,234 stars | +56 today',
            },
        ]);
    });

    it('沒有說明時仍可使用，並略過不是專案的連結', () => {
        const html = row('/acme/tool') + row('https://evil.example/a/b', 'x') + row('/login', 'x');
        expect(parseGitHubTrending(html).map((a) => a.title)).toEqual(['acme/tool — No description']);
    });

    it('最多取 5 個，頁面改版時回傳空陣列', () => {
        expect(parseGitHubTrending(row('/a/b', 'x').repeat(8))).toHaveLength(5);
        expect(parseGitHubTrending('<html></html>')).toEqual([]);
    });
});
