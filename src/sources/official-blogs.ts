import { normalizeUrl } from '../storage/history.js';
import type { NewsItemCandidate, NewsSource } from '../types.js';
import { fetchText } from '../utils/http.js';
import { logger } from '../utils/logger.js';

export interface OfficialFeedConfig {
  name: string;
  url: string;
}

export const OFFICIAL_FEEDS: readonly OfficialFeedConfig[] = [
  {
    name: 'Google Developers',
    url: 'https://developers.googleblog.com/feeds/posts/default?alt=rss',
  },
  {
    name: 'Google AI',
    url: 'https://blog.google/innovation-and-ai/rss/',
  },
  {
    name: 'OpenAI',
    url: 'https://openai.com/news/rss.xml',
  },
  {
    name: 'GitHub Changelog',
    url: 'https://github.blog/changelog/feed/',
  },
  {
    name: 'Vercel',
    url: 'https://vercel.com/atom',
  },
];

const FIVE_DAYS_MS = 5 * 86_400_000;
const MAX_DATELESS_HEAD_ITEMS = 3;
const MAX_UNSEEN_PER_FEED = 2;

function unwrapCdata(input: string): string {
  return input.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1');
}

function decodeXmlEntities(input: string): string {
  return unwrapCdata(input)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const cp = Number(num);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    });
}

function cleanText(raw: string): string {
  return decodeXmlEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

function extractTagValue(block: string, tagNames: readonly string[]): string | undefined {
  for (const tag of tagNames) {
    const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'i'));
    if (match?.[1]) {
      return match[1];
    }
  }
  return undefined;
}

function extractAtomLink(block: string): string {
  const alternateFirst =
    block.match(/<link\b[^>]*\brel=["']alternate["'][^>]*\bhref=["']([^"']+)["'][^>]*>/i) ??
    block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["']alternate["'][^>]*>/i);
  if (alternateFirst?.[1]) {
    return decodeXmlEntities(alternateFirst[1]).trim();
  }

  const anyLink = block.match(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
  return anyLink?.[1] ? decodeXmlEntities(anyLink[1]).trim() : '';
}

function extractRssLink(block: string): string {
  const rawLink = extractTagValue(block, ['link']);
  if (rawLink) {
    const cleaned = decodeXmlEntities(rawLink).trim();
    if (cleaned) return cleaned;
  }

  const guidMatch = block.match(
    /<guid\b[^>]*\bisPermaLink=["']true["'][^>]*>([\s\S]*?)<\/guid>/i
  );
  return guidMatch?.[1] ? decodeXmlEntities(guidMatch[1]).trim() : '';
}

function formatDayMonth(ms: number): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(ms));
}

export function parseFeedXml(xml: string, feedName: string): NewsItemCandidate[] {
  const isAtom = /<feed[\s>]/i.test(xml) && /<entry[\s>]/i.test(xml);
  const tag = isAtom ? 'entry' : 'item';
  const blocks = [...xml.matchAll(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, 'gi'))];
  const results: NewsItemCandidate[] = [];

  for (const match of blocks) {
    const block = match[1] ?? '';
    const rawTitle = extractTagValue(block, ['title']);
    const title = rawTitle ? cleanText(rawTitle) : '';
    const url = isAtom ? extractAtomLink(block) : extractRssLink(block);

    if (!title || !url || !/^https?:\/\//i.test(url)) {
      continue;
    }

    const rawDesc = extractTagValue(block, ['description', 'summary', 'content']);
    const snippet = rawDesc ? cleanText(rawDesc).slice(0, 500) : '';

    const rawDate = extractTagValue(block, ['pubDate', 'updated', 'published']);
    const parsedMs = rawDate ? Date.parse(decodeXmlEntities(rawDate).trim()) : Number.NaN;
    const hasValidDate = Number.isFinite(parsedMs);

    results.push({
      source: 'official-blogs',
      sourceLabel: feedName,
      title,
      url,
      description: snippet || `Thông báo chính thức từ ${feedName}.`,
      metrics: hasValidDate ? `${feedName} • ${formatDayMonth(parsedMs)}` : `${feedName} • Mới nhất`,
      publishedAt: hasValidDate ? new Date(parsedMs).toISOString() : undefined,
    });
  }

  return results;
}

export function createOfficialBlogsSource(
  feeds: readonly OfficialFeedConfig[] = OFFICIAL_FEEDS
): NewsSource {
  return {
    id: 'official-blogs',
    label: 'Blog Công nghệ & AI Chính chủ (Google, OpenAI, GitHub, Vercel)',
    emoji: '🏛️',
    maxItems: 4,

    async fetchCandidates(seenUrls?: ReadonlySet<string>): Promise<NewsItemCandidate[]> {
      const nowMs = Date.now();
      const cutoffMs = nowMs - FIVE_DAYS_MS;

      const settled = await Promise.allSettled(
        feeds.map((feed) =>
          fetchText(feed.url, {
            timeoutMs: 12_000,
            headers: {
              Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
            },
          })
        )
      );

      const perFeedLists: NewsItemCandidate[][] = [];
      const errors: string[] = [];

      for (let i = 0; i < feeds.length; i++) {
        const feed = feeds[i]!;
        const res = settled[i]!;

        if (res.status === 'rejected') {
          const errMsg = res.reason instanceof Error ? res.reason.message : String(res.reason);
          errors.push(`${feed.name}: ${errMsg}`);
          continue;
        }

        const parsed = parseFeedXml(res.value, feed.name);
        const picked: NewsItemCandidate[] = [];

        for (let idx = 0; idx < parsed.length; idx++) {
          if (picked.length >= MAX_UNSEEN_PER_FEED) break;
          const candidate = parsed[idx]!;

          if (candidate.publishedAt) {
            const ts = Date.parse(candidate.publishedAt);
            if (!Number.isFinite(ts) || ts < cutoffMs) continue;
          } else if (idx >= MAX_DATELESS_HEAD_ITEMS) {
            continue;
          }

          const norm = normalizeUrl(candidate.url);
          if (!norm || seenUrls?.has(norm)) continue;

          picked.push(candidate);
        }

        perFeedLists.push(picked);
      }

      if (perFeedLists.length === 0 && errors.length === feeds.length) {
        throw new Error(errors.join(' | '));
      }

      if (errors.length > 0) {
        logger.warn(`Một số blog chính chủ gặp lỗi (đã bỏ qua): ${errors.join(' | ')}`);
      }

      // Round-robin interleave so Google, OpenAI, GitHub & Vercel get balanced visibility
      const interleaved: NewsItemCandidate[] = [];
      for (let round = 0; round < MAX_UNSEEN_PER_FEED; round++) {
        for (const list of perFeedLists) {
          const item = list[round];
          if (item) interleaved.push(item);
        }
      }

      return interleaved;
    },
  };
}

export const officialBlogsSource = createOfficialBlogsSource();
