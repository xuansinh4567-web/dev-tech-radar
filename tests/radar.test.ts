import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config.js';
import {
  escapeHtml,
  formatDigestMessages,
  TELEGRAM_MAX_MESSAGE_LENGTH,
} from '../src/notifiers/telegram.js';
import { collectAllNews, type SourceSection } from '../src/sources/index.js';
import { parseFeedXml } from '../src/sources/official-blogs.js';
import { parseRedditAtomRss } from '../src/sources/reddit.js';
import { filterNewItems, normalizeUrl } from '../src/storage/history.js';
import { isAuthOrInvalidKeyError, parseGeminiJson } from '../src/summarizer/gemini.js';
import type { NewsItem, NewsSource, RadarDigest } from '../src/types.js';
import { formatFetchError } from '../src/utils/http.js';

describe('Telegram HTML escaping & splitting', () => {
  it('escapes HTML special characters including <pre>, &, ", >', () => {
    const raw = 'Pelican Ride – a 3D ASCII pelican on a bicycle, rendered in a single <pre> & "more"';
    const escaped = escapeHtml(raw);
    expect(escaped).toBe(
      'Pelican Ride – a 3D ASCII pelican on a bicycle, rendered in a single &lt;pre&gt; &amp; &quot;more&quot;'
    );
    expect(escaped).not.toContain('<pre>');
  });

  it('splits large digests into <= 4096 char chunks with balanced HTML tags', () => {
    const items: NewsItem[] = Array.from({ length: 32 }, (_, idx) => ({
      id: `gh-${idx + 1}`,
      source: 'github',
      sourceLabel: 'GitHub Trending',
      title: `org/awesome-dev-tool-${idx + 1} <alpha> & "v2"`,
      url: `https://github.com/org/awesome-dev-tool-${idx + 1}`,
      metrics: `⭐ ${(1500 - idx * 20).toLocaleString('en-US')} (+200/ngày) • TypeScript`,
      description: 'Mô tả gốc dài.',
    }));

    const sections: SourceSection[] = [
      {
        source: {
          id: 'github',
          label: 'GitHub Trending (AI, Web Dev, DevTools)',
          emoji: '🐙',
          maxItems: 32,
          async fetchCandidates() {
            return [];
          },
        },
        items,
      },
    ];

    const summariesById = new Map(
      items.map((item) => [
        item.id,
        {
          id: item.id,
          whatIsIt:
            'Đây là một công cụ CLI/SDK mã nguồn mở giúp tăng tốc quy trình phát triển AI Agent và tự động hóa kiểm thử web.',
          whyHotForDev:
            'Giúp developer giảm 50% thời gian cấu hình pipeline, hỗ trợ tích hợp trực tiếp với MCP và TypeScript strict mode.',
        },
      ])
    );

    const digest: RadarDigest = {
      headline: 'Nhiều công cụ AI Agent và DevTools đột phá trong tuần.',
      summariesById,
    };

    const chunks = formatDigestMessages(sections, digest, '08/12/2026');
    const totalLength = chunks.reduce((sum, c) => sum + c.length, 0);

    expect(totalLength).toBeGreaterThan(8000);
    expect(chunks.length).toBeGreaterThan(2);

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]!;
      expect(chunk.length).toBeLessThanOrEqual(TELEGRAM_MAX_MESSAGE_LENGTH);
      expect(chunk).toContain(`Phần ${i + 1}/${chunks.length}`);

      // Verify balanced <b>, <i>, <a>, <code> tags in every chunk
      for (const tag of ['b', 'i', 'a', 'code']) {
        const opens = (chunk.match(new RegExp(`<${tag}(?:\\s|>)`, 'g')) ?? []).length;
        const closes = (chunk.match(new RegExp(`</${tag}>`, 'g')) ?? []).length;
        expect(opens).toBe(closes);
      }
    }
  });
});

describe('History normalization & deduplication', () => {
  it('strips tracking parameters and trailing slashes', () => {
    const a = normalizeUrl('https://Example.com/posts/ai-agents/?utm_source=hn&utm_medium=web#top');
    const b = normalizeUrl('https://example.com/posts/ai-agents');
    expect(a).toBe('https://example.com/posts/ai-agents');
    expect(a).toBe(b);
  });

  it('filters seen URLs and deduplicates across sources in the same run', () => {
    const seen = new Set<string>([normalizeUrl('https://news.example.com/already-sent/')]);

    const firstSource = filterNewItems(
      [
        {
          source: 'github',
          sourceLabel: 'GitHub',
          title: 'Old item',
          url: 'https://news.example.com/already-sent?utm_source=gh',
        },
        {
          source: 'github',
          sourceLabel: 'GitHub',
          title: 'Shared story',
          url: 'https://blog.dev/shared-post/',
        },
      ],
      seen,
      5,
      'gh'
    );

    expect(firstSource).toHaveLength(1);
    expect(firstSource[0]?.title).toBe('Shared story');

    const secondSource = filterNewItems(
      [
        {
          source: 'hackernews',
          sourceLabel: 'HN',
          title: 'Shared story duplicate on HN',
          url: 'https://blog.dev/shared-post?utm_campaign=hn',
        },
        {
          source: 'hackernews',
          sourceLabel: 'HN',
          title: 'Unique HN story',
          url: 'https://blog.dev/unique-hn',
        },
      ],
      seen,
      5,
      'hn'
    );

    expect(secondSource).toHaveLength(1);
    expect(secondSource[0]?.title).toBe('Unique HN story');
  });
});

describe('Reddit Atom RSS parser', () => {
  it('parses Atom <entry> elements accurately', () => {
    const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Running Qwen 32B locally at 45 tok/s &amp; low VRAM</title>
          <link href="https://www.reddit.com/r/LocalLLaMA/comments/abc123/running_qwen/" />
          <updated>2026-12-07T18:00:00+00:00</updated>
          <content type="html">&lt;p&gt;Benchmark details on RTX 4090.&lt;/p&gt;</content>
        </entry>
      </feed>`;

    const items = parseRedditAtomRss(sampleXml, 'LocalLLaMA');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('Running Qwen 32B locally at 45 tok/s & low VRAM');
    expect(items[0]?.url).toBe('https://www.reddit.com/r/LocalLLaMA/comments/abc123/running_qwen/');
    expect(items[0]?.description).toContain('Benchmark details on RTX 4090.');
    expect(items[0]?.sourceLabel).toBe('Reddit r/LocalLLaMA');
  });
});

describe('Source fault isolation', () => {
  it('continues collecting remaining sources when one source throws', async () => {
    const failingSource: NewsSource = {
      id: 'reddit',
      label: 'Broken Source',
      emoji: '👽',
      maxItems: 3,
      async fetchCandidates() {
        throw new Error('Network blocked');
      },
    };

    const healthySource: NewsSource = {
      id: 'hackernews',
      label: 'Healthy Source',
      emoji: '🟧',
      maxItems: 5,
      async fetchCandidates() {
        return [
          {
            source: 'hackernews',
            sourceLabel: 'Hacker News',
            title: 'Working HN Story',
            url: 'https://example.com/working-hn',
          },
        ];
      },
    };

    const result = await collectAllNews([failingSource, healthySource], new Set());
    expect(result.failedSources).toHaveLength(1);
    expect(result.failedSources[0]?.source).toBe('Broken Source');
    expect(result.allNewItems).toHaveLength(1);
    expect(result.allNewItems[0]?.title).toBe('Working HN Story');
  });
});

describe('Auth error detection, network error wrapping & .env override', () => {
  it('detects 401 / ACCESS_TOKEN_TYPE_UNSUPPORTED and SERVICE_DISABLED auth errors for fast-fail', () => {
    expect(
      isAuthOrInvalidKeyError(
        new Error('{"error":{"code":401,"status":"UNAUTHENTICATED","reason":"ACCESS_TOKEN_TYPE_UNSUPPORTED"}}')
      )
    ).toBe(true);
    expect(
      isAuthOrInvalidKeyError(
        new Error('{"error":{"code":403,"status":"PERMISSION_DENIED","reason":"SERVICE_DISABLED"}}')
      )
    ).toBe(true);
    expect(isAuthOrInvalidKeyError({ status: 401, message: 'Unauthorized' })).toBe(true);
    expect(isAuthOrInvalidKeyError(new Error('503 Service Unavailable'))).toBe(false);
  });

  it('unwraps AggregateError causes from Node fetch into readable messages', () => {
    const agg = new AggregateError(
      [
        Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:443'), {
          code: 'ECONNREFUSED',
          address: '127.0.0.1',
          port: 443,
        }),
      ],
      'connect ECONNREFUSED'
    );
    const fetchErr = new TypeError('fetch failed', { cause: agg });
    const formatted = formatFetchError(fetchErr, 'https://www.reddit.com/r/LocalLLaMA/top.json');

    expect(formatted.message).toContain('ECONNREFUSED 127.0.0.1:443');
    expect(formatted.message).toContain('https://www.reddit.com/r/LocalLLaMA/top.json');
  });

  it('lets .env override pre-existing OS environment variables', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'radar-env-test-'));
    const prevKey = process.env.GEMINI_API_KEY;
    try {
      process.env.GEMINI_API_KEY = 'old-non-aistudio-os-token';
      await fs.writeFile(path.join(tmpDir, '.env'), 'GEMINI_API_KEY=AIzaTestOverride123\n', 'utf8');
      const cwdSpy = vi.spyOn(process, 'cwd').mockReturnValue(tmpDir);

      const cfg = loadConfig(['--dry-run']);
      expect(cfg.geminiApiKey).toBe('AIzaTestOverride123');

      cwdSpy.mockRestore();
    } finally {
      if (prevKey === undefined) {
        delete process.env.GEMINI_API_KEY;
      } else {
        process.env.GEMINI_API_KEY = prevKey;
      }
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('parses both raw JSON and fenced markdown JSON from Gemini', () => {
    const raw = parseGeminiJson('{"headline":"Hôm nay","items":[{"id":"gh-1","whatIsIt":"A","whyHotForDev":"B"}]}');
    expect(raw.headline).toBe('Hôm nay');
    expect(raw.items).toHaveLength(1);

    const fenced = parseGeminiJson(
      '```json\n{"headline":"Fenced","items":[{"id":"hn-1","whatIsIt":"C","whyHotForDev":"D"}]}\n```'
    );
    expect(fenced.headline).toBe('Fenced');
    expect(fenced.items[0]?.id).toBe('hn-1');
  });
});

describe('Official tech blog XML parser', () => {
  it('parses RSS 2.0 items with CDATA and pubDate (OpenAI / GitHub style)', () => {
    const rss = `<?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[Introducing DESIGN.md & Stitch Skills]]></title>
          <link>https://openai.com/index/example-post</link>
          <description><![CDATA[<p>Build reliable agents with <b>structured specs</b>.</p>]]></description>
          <pubDate>Wed, 09 Dec 2026 18:00:00 GMT</pubDate>
        </item>
      </channel></rss>`;

    const items = parseFeedXml(rss, 'OpenAI');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('Introducing DESIGN.md & Stitch Skills');
    expect(items[0]?.url).toBe('https://openai.com/index/example-post');
    expect(items[0]?.description).toBe('Build reliable agents with structured specs.');
    expect(items[0]?.publishedAt).toBe('2026-12-09T18:00:00.000Z');
    expect(items[0]?.metrics).toBe('OpenAI • 10/12');
  });

  it('parses Atom entries with link href, updated, and XHTML content (Vercel style)', () => {
    const atom = `<?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>Vercel Board now supports MCP Events</title>
          <link href="https://vercel.com/changelog/mcp-events" />
          <updated>2026-12-09T22:12:00.000Z</updated>
          <content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>Agents can subscribe via MCP.</p></div></content>
        </entry>
      </feed>`;

    const items = parseFeedXml(atom, 'Vercel');
    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe('Vercel Board now supports MCP Events');
    expect(items[0]?.url).toBe('https://vercel.com/changelog/mcp-events');
    expect(items[0]?.description).toBe('Agents can subscribe via MCP.');
    expect(items[0]?.publishedAt).toBe('2026-12-09T22:12:00.000Z');
  });

  it('parses RSS 2.0 items without pubDate (Google Developers style)', () => {
    const rss = `<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0"><channel>
        <item>
          <title>Announcing ADK for Kotlin 2.0</title>
          <link>https://developers.googleblog.com/adk-kotlin-2/</link>
          <description>Graph-based workflow orchestration for JVM.</description>
        </item>
      </channel></rss>`;

    const items = parseFeedXml(rss, 'Google Developers');
    expect(items).toHaveLength(1);
    expect(items[0]?.publishedAt).toBeUndefined();
    expect(items[0]?.metrics).toBe('Google Developers • Mới nhất');
  });
});
