import { filterNewItems } from '../storage/history.js';
import type { NewsItem, NewsSource } from '../types.js';
import { logger } from '../utils/logger.js';
import { githubSource } from './github.js';
import { hackerNewsSource } from './hackernews.js';
import { huggingFaceSource } from './huggingface.js';
import { officialBlogsSource } from './official-blogs.js';
import { redditSource } from './reddit.js';

/**
 * Danh sách nguồn tin mặc định.
 * Để mở rộng thêm nguồn mới (VD: Dev.to, Lobste.rs, Product Hunt),
 * chỉ cần tạo module mới implement `NewsSource` và thêm vào mảng này.
 */
export const ALL_SOURCES: NewsSource[] = [
  githubSource,
  officialBlogsSource,
  hackerNewsSource,
  huggingFaceSource,
  redditSource,
];

export interface SourceSection {
  source: NewsSource;
  items: NewsItem[];
}

export interface CollectionResult {
  sections: SourceSection[];
  allNewItems: NewsItem[];
  failedSources: Array<{ source: string; error: string }>;
}

export async function collectAllNews(
  sources: NewsSource[],
  existingSeenUrls: ReadonlySet<string>
): Promise<CollectionResult> {
  const workingSeenUrls = new Set<string>(existingSeenUrls);

  const settled = await Promise.allSettled(
    sources.map((source) => source.fetchCandidates(existingSeenUrls))
  );

  const sections: SourceSection[] = [];
  const allNewItems: NewsItem[] = [];
  const failedSources: Array<{ source: string; error: string }> = [];

  for (let i = 0; i < sources.length; i++) {
    const source = sources[i]!;
    const result = settled[i]!;

    if (result.status === 'rejected') {
      const errorMsg =
        result.reason instanceof Error ? result.reason.message : String(result.reason);
      logger.warn(
        `Nguồn "${source.label}" gặp lỗi (đã bỏ qua để các nguồn khác vẫn chạy): ${errorMsg}`
      );
      failedSources.push({ source: source.label, error: errorMsg });
      continue;
    }

    const candidates = result.value;
    const items = filterNewItems(candidates, workingSeenUrls, source.maxItems, source.id);
    logger.info(
      `Nguồn "${source.label}": thu thập ${candidates.length} ứng viên -> giữ lại ${items.length} tin mới.`
    );

    if (items.length > 0) {
      sections.push({ source, items });
      allNewItems.push(...items);
    }
  }

  return { sections, allNewItems, failedSources };
}
