import type { NewsItemCandidate, NewsSource } from '../types.js';
import { fetchJson } from '../utils/http.js';

interface AlgoliaHit {
  objectID: string;
  title?: string;
  url?: string | null;
  points?: number | null;
  num_comments?: number | null;
  created_at?: string;
}

interface AlgoliaResponse {
  hits: AlgoliaHit[];
}

interface FirebaseHnItem {
  id: number;
  type?: string;
  title?: string;
  url?: string;
  score?: number;
  descendants?: number;
  time?: number;
  dead?: boolean;
  deleted?: boolean;
}

const MIN_HN_SCORE = 150;

async function fetchFromAlgolia(sinceUnixSeconds: number): Promise<NewsItemCandidate[]> {
  const url =
    `https://hn.algolia.com/api/v1/search?tags=story` +
    `&numericFilters=created_at_i>${sinceUnixSeconds},points>${MIN_HN_SCORE}&hitsPerPage=30`;

  const data = await fetchJson<AlgoliaResponse>(url);
  const hits = (data.hits ?? [])
    .filter((hit) => Boolean(hit.title) && (hit.points ?? 0) > MIN_HN_SCORE)
    .sort((a, b) => (b.points ?? 0) - (a.points ?? 0));

  return hits.map((hit): NewsItemCandidate => {
    const discussionUrl = `https://news.ycombinator.com/item?id=${hit.objectID}`;
    const targetUrl = hit.url && hit.url.trim().length > 0 ? hit.url.trim() : discussionUrl;
    const comments = hit.num_comments ?? 0;

    return {
      source: 'hackernews',
      sourceLabel: 'Hacker News',
      title: hit.title!.trim(),
      url: targetUrl,
      description: `HN Discussion: ${discussionUrl} (${comments} comments)`,
      metrics: `▲ ${(hit.points ?? 0).toLocaleString('en-US')} pts • 💬 ${comments.toLocaleString('en-US')}`,
      publishedAt: hit.created_at,
    };
  });
}

async function fetchFromFirebaseFallback(sinceUnixSeconds: number): Promise<NewsItemCandidate[]> {
  const topIds = await fetchJson<number[]>('https://hacker-news.firebaseio.com/v0/topstories.json');
  const sliceIds = topIds.slice(0, 45);

  const settled = await Promise.allSettled(
    sliceIds.map((id) =>
      fetchJson<FirebaseHnItem>(`https://hacker-news.firebaseio.com/v0/item/${id}.json`)
    )
  );

  const validItems: FirebaseHnItem[] = [];
  for (const res of settled) {
    if (res.status !== 'fulfilled' || !res.value) continue;
    const item = res.value;
    if (
      item.type === 'story' &&
      !item.dead &&
      !item.deleted &&
      Boolean(item.title) &&
      (item.score ?? 0) > MIN_HN_SCORE &&
      (item.time ?? 0) >= sinceUnixSeconds
    ) {
      validItems.push(item);
    }
  }

  validItems.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  return validItems.map((item): NewsItemCandidate => {
    const discussionUrl = `https://news.ycombinator.com/item?id=${item.id}`;
    const targetUrl = item.url && item.url.trim().length > 0 ? item.url.trim() : discussionUrl;
    const comments = item.descendants ?? 0;

    return {
      source: 'hackernews',
      sourceLabel: 'Hacker News',
      title: item.title!.trim(),
      url: targetUrl,
      description: `HN Discussion: ${discussionUrl} (${comments} comments)`,
      metrics: `▲ ${(item.score ?? 0).toLocaleString('en-US')} pts • 💬 ${comments.toLocaleString('en-US')}`,
      publishedAt: item.time ? new Date(item.time * 1000).toISOString() : undefined,
    };
  });
}

export const hackerNewsSource: NewsSource = {
  id: 'hackernews',
  label: 'Hacker News nổi bật (>150 điểm)',
  emoji: '🟧',
  maxItems: 4,

  async fetchCandidates(): Promise<NewsItemCandidate[]> {
    const sinceUnixSeconds = Math.floor((Date.now() - 86_400_000) / 1000);
    try {
      return await fetchFromAlgolia(sinceUnixSeconds);
    } catch {
      return await fetchFromFirebaseFallback(sinceUnixSeconds);
    }
  },
};
