import type { SourceSection } from '../sources/index.js';
import type { NewsItem, RadarDigest } from '../types.js';
import { logger } from '../utils/logger.js';

export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function escapeHtmlAttr(url: string): string {
  return escapeHtml(url.trim());
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 3) return text.slice(0, maxChars);
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function formatSingleItemBlock(
  index: number,
  item: NewsItem,
  whatIsIt: string,
  whyHotForDev: string
): string {
  const safeUrl = escapeHtmlAttr(item.url);
  const safeTitle = escapeHtml(item.title);
  const metricsSuffix = item.metrics ? ` <code>${escapeHtml(item.metrics)}</code>` : '';

  return [
    `${index}. <a href="${safeUrl}"><b>${safeTitle}</b></a>${metricsSuffix}`,
    `• <b>Nó là gì?</b> ${escapeHtml(whatIsIt)}`,
    `• <b>Tại sao hot / Ứng dụng:</b> ${escapeHtml(whyHotForDev)}`,
  ].join('\n');
}

function buildSafeItemBlock(
  index: number,
  item: NewsItem,
  digest: RadarDigest,
  maxBlockLength: number
): string {
  const summary = digest.summariesById.get(item.id);
  let whatIsIt = summary?.whatIsIt || item.description || item.title;
  let whyHotForDev =
    summary?.whyHotForDev || `Đang nhận được nhiều sự quan tâm trên ${item.sourceLabel}.`;

  let block = formatSingleItemBlock(index, item, whatIsIt, whyHotForDev);
  if (block.length <= maxBlockLength) return block;

  // Progressively trim plain text fields BEFORE escaping/wrapping HTML so tags stay balanced
  for (const limit of [320, 180, 100, 50]) {
    whatIsIt = truncateText(whatIsIt, limit);
    whyHotForDev = truncateText(whyHotForDev, limit);
    block = formatSingleItemBlock(index, item, whatIsIt, whyHotForDev);
    if (block.length <= maxBlockLength) return block;
  }

  // Last-resort safeguard if URL or title itself is extraordinarily long
  const compactItem: NewsItem = {
    ...item,
    title: truncateText(item.title, 120),
    metrics: item.metrics ? truncateText(item.metrics, 40) : undefined,
  };
  return formatSingleItemBlock(index, compactItem, truncateText(whatIsIt, 60), truncateText(whyHotForDev, 60));
}

export function formatDigestMessages(
  sections: SourceSection[],
  digest: RadarDigest,
  dateStr: string,
  maxLen = TELEGRAM_MAX_MESSAGE_LENGTH
): string[] {
  const nonEmptySections = sections.filter((s) => s.items.length > 0);
  if (nonEmptySections.length === 0) {
    return [];
  }

  // Reserve space for potential "\n\n<i>📄 Phần XX/YY</i>" footer
  const footerReserve = 36;
  const effectiveMax = Math.max(400, maxLen - footerReserve);

  const headerBlock =
    `📡 <b>DEV TECH RADAR — ${escapeHtml(dateStr)}</b>\n` +
    `<i>${escapeHtml(digest.headline)}</i>`;

  const rawChunks: string[] = [];
  let current = headerBlock;

  const flushCurrent = (): void => {
    if (current.trim().length > 0) {
      rawChunks.push(current);
      current = '';
    }
  };

  const appendBlock = (block: string, continuationHeader?: string): void => {
    if (!current) {
      if (continuationHeader && continuationHeader.length + 2 + block.length <= effectiveMax) {
        current = `${continuationHeader}\n\n${block}`;
      } else {
        current = block;
      }
      return;
    }

    const candidate = `${current}\n\n${block}`;
    if (candidate.length <= effectiveMax) {
      current = candidate;
      return;
    }

    flushCurrent();
    if (continuationHeader && continuationHeader.length + 2 + block.length <= effectiveMax) {
      current = `${continuationHeader}\n\n${block}`;
    } else {
      current = block;
    }
  };

  for (const section of nonEmptySections) {
    const sectionHeader = `${section.source.emoji} <b>${escapeHtml(section.source.label)}</b>`;
    const continuationHeader = `${section.source.emoji} <b>${escapeHtml(section.source.label)} (tiếp)</b>`;

    const firstItemBlock = buildSafeItemBlock(1, section.items[0]!, digest, effectiveMax - sectionHeader.length - 4);
    const headerPlusFirst = `${sectionHeader}\n\n${firstItemBlock}`;

    // Keep section header attached to at least its first item
    if (!current) {
      current = headerPlusFirst;
    } else if (current.length + 2 + headerPlusFirst.length <= effectiveMax) {
      current = `${current}\n\n${headerPlusFirst}`;
    } else {
      flushCurrent();
      current = headerPlusFirst;
    }

    for (let i = 1; i < section.items.length; i++) {
      const itemBlock = buildSafeItemBlock(
        i + 1,
        section.items[i]!,
        digest,
        effectiveMax - continuationHeader.length - 4
      );
      appendBlock(itemBlock, continuationHeader);
    }
  }

  flushCurrent();

  if (rawChunks.length <= 1) {
    return rawChunks;
  }

  const total = rawChunks.length;
  return rawChunks.map((chunk, idx) => `${chunk}\n\n<i>📄 Phần ${idx + 1}/${total}</i>`);
}

interface TelegramApiResponse {
  ok: boolean;
  description?: string;
  error_code?: number;
  parameters?: {
    retry_after?: number;
  };
}

export interface SendTelegramOptions {
  botToken: string;
  chatId: string;
  threadId?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendSingleChunk(
  endpoint: string,
  payload: Record<string, unknown>
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    const data = (await response.json()) as TelegramApiResponse;
    if (response.ok && data.ok) {
      return;
    }

    if (response.status === 429 && attempt === 0) {
      const waitSec = data.parameters?.retry_after ?? 5;
      logger.warn(`Telegram rate limit (429), chờ ${waitSec}s trước khi thử lại...`);
      await sleep(waitSec * 1000);
      continue;
    }

    throw new Error(
      `Telegram API lỗi (${response.status}): ${data.description || response.statusText}`
    );
  }
}

export async function sendTelegramMessages(
  messages: string[],
  options: SendTelegramOptions
): Promise<void> {
  if (messages.length === 0) return;

  const endpoint = `https://api.telegram.org/bot${options.botToken}/sendMessage`;
  const parsedThreadId = options.threadId ? Number(options.threadId) : undefined;

  for (let i = 0; i < messages.length; i++) {
    const text = messages[i]!;
    if (text.length > TELEGRAM_MAX_MESSAGE_LENGTH) {
      throw new Error(
        `Tin nhắn phần ${i + 1} vượt quá ${TELEGRAM_MAX_MESSAGE_LENGTH} ký tự (${text.length}).`
      );
    }

    const payload: Record<string, unknown> = {
      chat_id: options.chatId,
      text,
      parse_mode: 'HTML',
      link_preview_options: { is_disabled: true },
    };

    if (parsedThreadId && Number.isFinite(parsedThreadId)) {
      payload.message_thread_id = parsedThreadId;
    }

    await sendSingleChunk(endpoint, payload);
    logger.success(`Đã gửi Telegram phần ${i + 1}/${messages.length} (${text.length} ký tự).`);

    if (i < messages.length - 1) {
      await sleep(500);
    }
  }
}
