import type { NewsItemCandidate, NewsSource } from '../types.js';
import { fetchJson } from '../utils/http.js';

interface HfDailyPaperEntry {
  title?: string;
  summary?: string;
  publishedAt?: string;
  numComments?: number;
  paper?: {
    id: string;
    title?: string;
    summary?: string;
    ai_summary?: string;
    upvotes?: number;
    publishedAt?: string;
    submittedOnDailyAt?: string;
    githubRepo?: string;
    githubStars?: number;
  };
}

interface HfTrendingModelResponse {
  recentlyTrending?: Array<{
    repoData?: {
      id: string;
      likes?: number;
      downloads?: number;
      pipeline_tag?: string;
    };
  }>;
}

function getPaperTimestampMs(entry: HfDailyPaperEntry): number {
  const dateStr =
    entry.paper?.submittedOnDailyAt || entry.publishedAt || entry.paper?.publishedAt || '';
  const ms = Date.parse(dateStr);
  return Number.isFinite(ms) ? ms : 0;
}

export const huggingFaceSource: NewsSource = {
  id: 'huggingface',
  label: 'Hugging Face Daily Papers & AI',
  emoji: '🤗',
  maxItems: 3,

  async fetchCandidates(): Promise<NewsItemCandidate[]> {
    const papers = await fetchJson<HfDailyPaperEntry[]>(
      'https://huggingface.co/api/daily_papers'
    );

    const validPapers = (Array.isArray(papers) ? papers : []).filter((item) =>
      Boolean(item.paper?.id && (item.title || item.paper?.title))
    );

    const maxTs = validPapers.reduce(
      (max, item) => Math.max(max, getPaperTimestampMs(item)),
      0
    );
    const cutoffMs = maxTs > 0 ? maxTs - 48 * 3_600_000 : 0;

    const recentBatch =
      cutoffMs > 0
        ? validPapers.filter((item) => {
            const ts = getPaperTimestampMs(item);
            return ts === 0 || ts >= cutoffMs;
          })
        : validPapers;

    const pool = recentBatch.length >= 3 ? recentBatch : validPapers;

    const sortedPapers = [...pool].sort((a, b) => {
      const upvoteDiff = (b.paper?.upvotes ?? 0) - (a.paper?.upvotes ?? 0);
      if (upvoteDiff !== 0) return upvoteDiff;
      return (b.numComments ?? 0) - (a.numComments ?? 0);
    });

    const candidates: NewsItemCandidate[] = sortedPapers.map((entry): NewsItemCandidate => {
      const paper = entry.paper!;
      const title = (entry.title || paper.title || '').replace(/\s+/g, ' ').trim();
      const rawSummary = (paper.ai_summary || entry.summary || paper.summary || '')
        .replace(/\s+/g, ' ')
        .trim();

      const descParts: string[] = [];
      if (rawSummary) descParts.push(rawSummary);
      if (paper.githubRepo) descParts.push(`GitHub: ${paper.githubRepo}`);

      const upvotes = paper.upvotes ?? 0;
      const codeBadge = paper.githubRepo ? ' • 📦 Có code' : '';

      return {
        source: 'huggingface',
        sourceLabel: 'Hugging Face Daily Papers',
        title,
        url: `https://huggingface.co/papers/${paper.id}`,
        description: descParts.join(' | ').slice(0, 700),
        metrics: `🤗 ${upvotes.toLocaleString('en-US')} upvotes${codeBadge}`,
        publishedAt: paper.submittedOnDailyAt || entry.publishedAt,
      };
    });

    // Supplement with trending AI models if daily papers list is unusually short
    if (candidates.length < 6) {
      try {
        const trending = await fetchJson<HfTrendingModelResponse>(
          'https://huggingface.co/api/trending?type=model&limit=10'
        );
        for (const entry of trending.recentlyTrending ?? []) {
          const repo = entry.repoData;
          if (!repo?.id) continue;
          const tag = repo.pipeline_tag ? ` (${repo.pipeline_tag})` : '';
          candidates.push({
            source: 'huggingface',
            sourceLabel: 'Hugging Face Trending Models',
            title: `${repo.id}${tag}`,
            url: `https://huggingface.co/${repo.id}`,
            description: `Model AI đang trending trên Hugging Face${repo.pipeline_tag ? ` cho tác vụ ${repo.pipeline_tag}` : ''}.`,
            metrics: `❤️ ${(repo.likes ?? 0).toLocaleString('en-US')} likes • ⬇️ ${(repo.downloads ?? 0).toLocaleString('en-US')} downloads`,
          });
        }
      } catch {
        // Optional supplement; ignore if unavailable
      }
    }

    return candidates;
  },
};
