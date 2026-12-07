import fs from 'node:fs/promises';
import type { NewsItem, NewsItemCandidate, SentHistoryEntry, SentHistoryFile } from '../types.js';

const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'ref',
  'fbclid',
  'gclid',
]);

export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';

  try {
    const parsed = new URL(trimmed);
    parsed.protocol = parsed.protocol.toLowerCase();
    parsed.hostname = parsed.hostname.toLowerCase();
    parsed.hash = '';

    for (const key of [...parsed.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase())) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.searchParams.sort();

    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }

    return parsed.toString();
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export async function loadHistory(filePath: string): Promise<{
  raw: SentHistoryFile;
  seenUrls: Set<string>;
}> {
  let content: string;
  try {
    content = await fs.readFile(filePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        raw: { updatedAt: null, items: [] },
        seenUrls: new Set<string>(),
      };
    }
    throw err;
  }

  if (!content.trim()) {
    return {
      raw: { updatedAt: null, items: [] },
      seenUrls: new Set<string>(),
    };
  }

  const parsed = JSON.parse(content) as unknown;
  let items: SentHistoryEntry[] = [];
  let updatedAt: string | null = null;

  if (Array.isArray(parsed)) {
    items = parsed.map((entry) => {
      if (typeof entry === 'string') {
        return {
          url: entry,
          normalizedUrl: normalizeUrl(entry),
          title: '',
          source: 'unknown',
          sentAt: '',
        };
      }
      const obj = entry as Partial<SentHistoryEntry>;
      const url = obj.url ?? '';
      return {
        url,
        normalizedUrl: obj.normalizedUrl || normalizeUrl(url),
        title: obj.title ?? '',
        source: obj.source ?? 'unknown',
        sentAt: obj.sentAt ?? '',
      };
    });
  } else if (parsed && typeof parsed === 'object') {
    const fileObj = parsed as Partial<SentHistoryFile>;
    updatedAt = fileObj.updatedAt ?? null;
    items = Array.isArray(fileObj.items)
      ? fileObj.items.map((entry) => ({
          url: entry.url,
          normalizedUrl: entry.normalizedUrl || normalizeUrl(entry.url),
          title: entry.title ?? '',
          source: entry.source ?? 'unknown',
          sentAt: entry.sentAt ?? '',
        }))
      : [];
  }

  const seenUrls = new Set<string>();
  for (const item of items) {
    if (item.normalizedUrl) seenUrls.add(item.normalizedUrl);
    if (item.url) seenUrls.add(normalizeUrl(item.url));
  }

  return {
    raw: { updatedAt, items },
    seenUrls,
  };
}

export function filterNewItems(
  candidates: NewsItemCandidate[],
  seenUrls: Set<string>,
  limit: number,
  idPrefix: string
): NewsItem[] {
  const accepted: NewsItem[] = [];

  for (const candidate of candidates) {
    if (accepted.length >= limit) break;
    const normalized = normalizeUrl(candidate.url);
    if (!normalized || seenUrls.has(normalized)) {
      continue;
    }

    seenUrls.add(normalized);
    accepted.push({
      ...candidate,
      id: `${idPrefix}-${accepted.length + 1}`,
    });
  }

  return accepted;
}

export async function saveHistory(
  filePath: string,
  existing: SentHistoryFile,
  newlySent: NewsItem[],
  maxEntries = 5000
): Promise<void> {
  const nowIso = new Date().toISOString();
  const additions: SentHistoryEntry[] = newlySent.map((item) => ({
    url: item.url,
    normalizedUrl: normalizeUrl(item.url),
    title: item.title,
    source: item.source,
    sentAt: nowIso,
  }));

  const combined = [...existing.items, ...additions];
  const trimmed = combined.length > maxEntries ? combined.slice(-maxEntries) : combined;

  const payload: SentHistoryFile = {
    updatedAt: nowIso,
    items: trimmed,
  };

  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}
