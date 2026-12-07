export type SourceId = 'github' | 'hackernews' | 'huggingface' | 'reddit' | (string & {});

export interface NewsItem {
  id: string;
  source: SourceId;
  sourceLabel: string;
  title: string;
  url: string;
  description?: string;
  metrics?: string;
  publishedAt?: string;
}

export type NewsItemCandidate = Omit<NewsItem, 'id'>;

export interface NewsSource {
  id: SourceId;
  label: string;
  emoji: string;
  maxItems: number;
  /**
   * Fetch ranked candidate items (newest/top-trending first).
   * Passing `seenUrls` is optional and helps multi-feed sources (like Reddit)
   * balance quotas across sub-feeds after deduplication.
   */
  fetchCandidates(seenUrls?: ReadonlySet<string>): Promise<NewsItemCandidate[]>;
}

export interface ItemSummary {
  id: string;
  whatIsIt: string;
  whyHotForDev: string;
}

export interface RadarDigest {
  headline: string;
  summariesById: Map<string, ItemSummary>;
}

export interface SentHistoryEntry {
  url: string;
  normalizedUrl: string;
  title: string;
  source: string;
  sentAt: string;
}

export interface SentHistoryFile {
  updatedAt: string | null;
  items: SentHistoryEntry[];
}
