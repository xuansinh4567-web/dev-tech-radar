import { normalizeUrl } from '../storage/history.js';
import type { NewsItemCandidate, NewsSource } from '../types.js';
import { DEFAULT_USER_AGENT, fetchJson, fetchText } from '../utils/http.js';
import { logger } from '../utils/logger.js';

interface RedditListingChild {
  data: {
    title: string;
    permalink: string;
    url?: string;
    is_self?: boolean;
    selftext?: string;
    score?: number;
    num_comments?: number;
    stickied?: boolean;
    pinned?: boolean;
    created_utc?: number;
  };
}

interface RedditListingResponse {
  data?: {
    children?: RedditListingChild[];
  };
}

const DEFAULT_SUBREDDITS = ['LocalLLaMA', 'programming'] as const;
const MAX_PER_SUBREDDIT = 3;

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, num) => String.fromCharCode(Number(num)));
}

function stripHtmlTags(html: string): string {
  return decodeXmlEntities(html)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseRedditAtomRss(xml: string, subreddit: string): NewsItemCandidate[] {
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi)];
  const results: NewsItemCandidate[] = [];

  for (const match of entries) {
    const block = match[1] ?? '';
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
    const contentMatch = block.match(/<content[^>]*>([\s\S]*?)<\/content>/i);
    const updatedMatch = block.match(/<updated>([\s\S]*?)<\/updated>/i);

    const title = titleMatch?.[1] ? decodeXmlEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';
    const url = linkMatch?.[1] ? decodeXmlEntities(linkMatch[1]).trim() : '';
    if (!title || !url) continue;

    const snippet = contentMatch?.[1]
      ? stripHtmlTags(contentMatch[1]).slice(0, 500)
      : `Bài viết nổi bật trên r/${subreddit}.`;

    results.push({
      source: 'reddit',
      sourceLabel: `Reddit r/${subreddit}`,
      title,
      url,
      description: snippet,
      metrics: `r/${subreddit} • Top hôm nay`,
      publishedAt: updatedMatch?.[1]?.trim(),
    });
  }

  return results;
}

async function fetchSubreddit(subreddit: string): Promise<NewsItemCandidate[]> {
  const jsonUrl = `https://www.reddit.com/r/${subreddit}/top.json?t=day&limit=15&raw_json=1`;

  try {
    const data = await fetchJson<RedditListingResponse>(jsonUrl, {
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
    });

    const children = data.data?.children ?? [];
    return children
      .map((c) => c.data)
      .filter((post) => Boolean(post?.title) && !post.stickied && !post.pinned)
      .map((post): NewsItemCandidate => {
        const redditPermalink = `https://www.reddit.com${post.permalink}`;
        const externalUrl = post.url?.trim();
        const isExternal =
          !post.is_self &&
          Boolean(externalUrl) &&
          !externalUrl!.includes('reddit.com') &&
          !externalUrl!.includes('redd.it');

        const url = isExternal ? externalUrl! : redditPermalink;
        const descParts: string[] = [];
        if (post.selftext?.trim()) {
          descParts.push(post.selftext.replace(/\s+/g, ' ').trim().slice(0, 450));
        }
        if (isExternal) {
          descParts.push(`Thảo luận Reddit: ${redditPermalink}`);
        }

        const score = post.score ?? 0;
        const comments = post.num_comments ?? 0;

        return {
          source: 'reddit',
          sourceLabel: `Reddit r/${subreddit}`,
          title: post.title.replace(/\s+/g, ' ').trim(),
          url,
          description: descParts.join(' | ') || `Bài viết nổi bật trên r/${subreddit}.`,
          metrics: `r/${subreddit} • ▲ ${score.toLocaleString('en-US')} • 💬 ${comments.toLocaleString('en-US')}`,
          publishedAt: post.created_utc
            ? new Date(post.created_utc * 1000).toISOString()
            : undefined,
        };
      });
  } catch (jsonErr) {
    // Fallback to Reddit Atom RSS if JSON endpoint is blocked (403/429) or fails to parse
    const rssUrl = `https://www.reddit.com/r/${subreddit}/top/.rss?t=day&limit=15`;
    try {
      const xml = await fetchText(rssUrl, {
        headers: {
          'User-Agent': DEFAULT_USER_AGENT,
          Accept: 'application/atom+xml, application/xml, text/xml',
        },
      });
      const parsed = parseRedditAtomRss(xml, subreddit);
      if (parsed.length === 0) {
        throw new Error(`RSS trả về 0 bài viết từ r/${subreddit}`);
      }
      return parsed;
    } catch (rssErr) {
      const jsonMsg = jsonErr instanceof Error ? jsonErr.message : String(jsonErr);
      const rssMsg = rssErr instanceof Error ? rssErr.message : String(rssErr);
      throw new Error(`r/${subreddit} JSON (${jsonMsg}) & RSS (${rssMsg})`);
    }
  }
}

export function createRedditSource(
  subreddits: readonly string[] = DEFAULT_SUBREDDITS,
  limitPerSubreddit = MAX_PER_SUBREDDIT
): NewsSource {
  return {
    id: 'reddit',
    label: 'Reddit (r/LocalLLaMA & r/programming)',
    emoji: '👽',
    maxItems: subreddits.length * limitPerSubreddit,

    async fetchCandidates(seenUrls?: ReadonlySet<string>): Promise<NewsItemCandidate[]> {
      const settled = await Promise.allSettled(subreddits.map((sub) => fetchSubreddit(sub)));

      const selected: NewsItemCandidate[] = [];
      const errors: string[] = [];

      for (const result of settled) {
        if (result.status === 'rejected') {
          errors.push(
            result.reason instanceof Error ? result.reason.message : String(result.reason)
          );
          continue;
        }

        const pickedFromSub: NewsItemCandidate[] = [];
        for (const candidate of result.value) {
          if (pickedFromSub.length >= limitPerSubreddit) break;
          const norm = normalizeUrl(candidate.url);
          if (!norm || seenUrls?.has(norm)) continue;
          pickedFromSub.push(candidate);
        }
        selected.push(...pickedFromSub);
      }

      if (selected.length === 0 && errors.length === subreddits.length) {
        throw new Error(errors.join(' | '));
      }

      if (errors.length > 0) {
        logger.warn(`Một phần nguồn Reddit gặp lỗi: ${errors.join(' | ')}`);
      }

      return selected;
    },
  };
}

export const redditSource = createRedditSource();
