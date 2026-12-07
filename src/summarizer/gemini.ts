import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import type { ItemSummary, NewsItem, RadarDigest } from '../types.js';
import { logger } from '../utils/logger.js';

export interface GeminiDigestJson {
  headline: string;
  items: Array<{
    id: string;
    whatIsIt: string;
    whyHotForDev: string;
  }>;
}

export interface SummarizeOptions {
  apiKey?: string;
  preferredModel?: string;
  dryRun?: boolean;
}

const SYSTEM_INSTRUCTION = `Bạn là Senior Developer Advocate biên tập bản tin công nghệ hàng ngày "Dev Tech Radar" cho lập trình viên Việt Nam.

Nhiệm vụ: Nhận danh sách các tin tức/dự án/bài báo công nghệ mới nhất và trả về JSON tóm tắt súc tích bằng tiếng Việt.

Quy tắc bắt buộc:
1. Viết tiếng Việt tự nhiên, rõ ràng, chuyên nghiệp; giữ nguyên các thuật ngữ chuyên ngành phổ biến (LLM, Agent, MCP, RAG, CLI, Rust, TypeScript, WebAssembly, GPU, v.v.).
2. Với MỖI phần tử trong đầu vào, trả về đúng 1 phần tử tương ứng trong mảng "items":
   - "id": giữ nguyên chính xác id đầu vào (không đổi chữ hoa/thường).
   - "whatIsIt": ĐÚNG 1 câu ngắn gọn, dễ hiểu giải thích dự án / bài viết / nghiên cứu này là gì.
   - "whyHotForDev": 1–2 câu ngắn gọn giải thích tại sao nó đang được chú ý và mang lại ứng dụng / giá trị thực tế gì cho developer.
3. "headline": 1 câu tiêu đề tổng quan ngắn gọn (dưới 120 ký tự) tóm bắt chủ đề nổi bật nhất của bản tin hôm nay.
4. TUYỆT ĐỐI KHÔNG bịa đặt thông tin không có trong dữ liệu đầu vào; KHÔNG chèn thẻ HTML hay Markdown vào trong các chuỗi JSON.
5. Định dạng JSON trả về bắt buộc (chỉ trả về duy nhất 1 JSON object hợp lệ, không kèm văn bản giải thích):
{
  "headline": "Tiêu đề tổng quan ngắn gọn bằng tiếng Việt",
  "items": [
    {
      "id": "gh-1",
      "whatIsIt": "1 câu ngắn gọn giải thích nó là gì.",
      "whyHotForDev": "1-2 câu ngắn gọn giải thích tại sao hot và ứng dụng cho dev."
    }
  ]
}`;

export function parseGeminiJson(rawText: string): GeminiDigestJson {
  let cleaned = rawText.trim();
  if (cleaned.startsWith('```')) {
    cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  }
  return JSON.parse(cleaned) as GeminiDigestJson;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildFallbackSummary(item: NewsItem, prefix = ''): ItemSummary {
  const rawDesc = (item.description || '').replace(/\s+/g, ' ').trim();
  const shortDesc = rawDesc
    ? rawDesc.slice(0, 180) + (rawDesc.length > 180 ? '...' : '')
    : `${item.title} từ ${item.sourceLabel}.`;

  return {
    id: item.id,
    whatIsIt: `${prefix}${shortDesc}`,
    whyHotForDev: item.metrics
      ? `Đang thu hút cộng đồng (${item.metrics}); phù hợp để dev tham khảo xu hướng mới.`
      : `Bài viết/dự án nổi bật trong ngày từ ${item.sourceLabel}.`,
  };
}

function buildDryRunFallbackDigest(items: NewsItem[], reason: string): RadarDigest {
  const summariesById = new Map<string, ItemSummary>();
  for (const item of items) {
    summariesById.set(item.id, buildFallbackSummary(item, `[${reason}] `));
  }
  return {
    headline: `Bản xem trước (${reason}) gồm ${items.length} tin nổi bật cho developer.`,
    summariesById,
  };
}

function selectThinkingLevel(model: string): ThinkingLevel {
  return /3\.[78]|pro|4-/i.test(model) ? ThinkingLevel.LOW : ThinkingLevel.MINIMAL;
}

function buildModelCandidates(preferredModel?: string): string[] {
  const defaults = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-flash-lite-latest',
  ];
  if (!preferredModel) return defaults;
  return [...new Set([preferredModel, ...defaults])];
}

export function isAuthOrInvalidKeyError(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  if (status === 401) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /401|UNAUTHENTICATED|API_KEY_INVALID|ACCESS_TOKEN_TYPE_UNSUPPORTED|API key not valid|SERVICE_DISABLED|has not been used in project/i.test(
    msg
  );
}

export async function summarizeWithGemini(
  items: NewsItem[],
  options: SummarizeOptions
): Promise<RadarDigest> {
  if (items.length === 0) {
    return {
      headline: 'Không có tin mới hôm nay.',
      summariesById: new Map(),
    };
  }

  if (!options.apiKey) {
    if (options.dryRun) {
      logger.warn('Chế độ --dry-run thiếu GEMINI_API_KEY, sử dụng bản tóm tắt mẫu cục bộ.');
      return buildDryRunFallbackDigest(items, 'Preview chưa có GEMINI_API_KEY');
    }
    throw new Error('Thiếu GEMINI_API_KEY để gọi Gemini API.');
  }

  const ai = new GoogleGenAI({
    apiKey: options.apiKey,
    httpOptions: { apiVersion: 'v1beta', timeout: 40_000 },
  });
  const modelsToTry = buildModelCandidates(options.preferredModel);

  const payloadForPrompt = items.map((item) => ({
    id: item.id,
    sourceLabel: item.sourceLabel,
    title: item.title,
    url: item.url,
    metrics: item.metrics ?? '',
    description: item.description ?? '',
  }));

  const userPrompt =
    `Hãy tóm tắt ${items.length} tin công nghệ sau đây theo đúng schema JSON yêu cầu:\n\n` +
    JSON.stringify(payloadForPrompt, null, 2);

  let lastError: unknown;
  let authFailed = false;

  modelLoop: for (const model of modelsToTry) {
    const maxAttempts = model.includes('flash-lite') ? 3 : 2;
    let thinkingLevel: ThinkingLevel | undefined = selectThinkingLevel(model);

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        logger.info(`Đang tóm tắt ${items.length} tin bằng Gemini model "${model}"...`);

        const response = await ai.models.generateContent({
          model,
          contents: userPrompt,
          config: {
            systemInstruction: SYSTEM_INSTRUCTION,
            temperature: 0.3,
            responseMimeType: 'application/json',
            ...(thinkingLevel !== undefined
              ? { thinkingConfig: { thinkingLevel } }
              : {}),
          },
        });

        const rawText = response.text?.trim();
        if (!rawText) {
          throw new Error('Gemini API trả về nội dung rỗng.');
        }

        const parsed = parseGeminiJson(rawText);
        const summariesById = new Map<string, ItemSummary>();

        for (const summary of parsed.items ?? []) {
          if (!summary?.id) continue;
          summariesById.set(summary.id, {
            id: summary.id,
            whatIsIt: (summary.whatIsIt || '').replace(/\s+/g, ' ').trim(),
            whyHotForDev: (summary.whyHotForDev || '').replace(/\s+/g, ' ').trim(),
          });
        }

        // Guarantee every input item has a summary even if model skipped an item
        for (const item of items) {
          const existing = summariesById.get(item.id);
          if (!existing || !existing.whatIsIt || !existing.whyHotForDev) {
            summariesById.set(item.id, buildFallbackSummary(item));
          }
        }

        logger.success(`Gemini (${model}) đã tóm tắt xong ${items.length} tin.`);
        return {
          headline:
            parsed.headline?.replace(/\s+/g, ' ').trim() ||
            `Tổng hợp ${items.length} cập nhật công nghệ nổi bật dành cho developer.`,
          summariesById,
        };
      } catch (err) {
        lastError = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isAuthOrInvalidKeyError(err)) {
          authFailed = true;
          if (/SERVICE_DISABLED|aiplatform\.googleapis\.com/i.test(msg)) {
            const activationUrlMatch = msg.match(
              /https:\/\/console\.developers\.google\.com\/apis\/api\/aiplatform\.googleapis\.com\/[^\s"\\]+/
            );
            const enableHint = activationUrlMatch
              ? ` Vui lòng bấm Enable API tại: ${activationUrlMatch[0]} (sau đó chờ 1–2 phút).`
              : '';
            logger.error(
              `Key "AQ...." là Vertex AI Express Key nhưng API "aiplatform.googleapis.com" chưa được bật trên Google Cloud project.${enableHint} Hoặc tạo API Key miễn phí bắt đầu bằng "AIza..." tại https://aistudio.google.com/apikey để dùng ngay.`
            );
          } else {
            logger.error(
              'GEMINI_API_KEY không hợp lệ hoặc chưa có quyền truy cập Gemini API. Vui lòng kiểm tra lại API Key từ Google AI Studio (https://aistudio.google.com/apikey).'
            );
          }
          break modelLoop;
        }

        // Downgrade or disable thinkingLevel cleanly if a model rejects the current level
        if (thinkingLevel !== undefined && /400|INVALID_ARGUMENT/i.test(msg) && /thinking/i.test(msg)) {
          if (thinkingLevel === ThinkingLevel.MINIMAL) {
            thinkingLevel = ThinkingLevel.LOW;
            logger.warn(`Model "${model}" không hỗ trợ MINIMAL thinking, chuyển sang LOW.`);
          } else {
            thinkingLevel = undefined;
            logger.warn(`Model "${model}" không hỗ trợ thinkingConfig, thử lại không dùng thinkingConfig.`);
          }
          attempt--;
          continue;
        }

        logger.warn(`Gemini (${model}) lần thử ${attempt + 1}/${maxAttempts} thất bại: ${msg}`);
        if (attempt < maxAttempts - 1) {
          const backoffMs = 2000 * 2 ** attempt + Math.floor(Math.random() * 500);
          await sleep(backoffMs);
        }
      }
    }
  }

  if (options.dryRun) {
    logger.warn('Không gọi được Gemini API trong chế độ --dry-run, dùng bản tóm tắt mẫu cục bộ.');
    return buildDryRunFallbackDigest(
      items,
      authFailed ? 'Preview chưa có GEMINI_API_KEY hợp lệ' : 'Preview lỗi kết nối Gemini'
    );
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
