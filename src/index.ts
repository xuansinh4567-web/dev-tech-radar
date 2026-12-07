import { loadConfig } from './config.js';
import { formatDigestMessages, sendTelegramMessages } from './notifiers/telegram.js';
import { ALL_SOURCES, collectAllNews } from './sources/index.js';
import { loadHistory, saveHistory } from './storage/history.js';
import { summarizeWithGemini } from './summarizer/gemini.js';
import { logger } from './utils/logger.js';

function formatVietnamDate(date = new Date()): string {
  return new Intl.DateTimeFormat('vi-VN', {
    timeZone: 'Asia/Ho_Chi_Minh',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

async function main(): Promise<void> {
  const config = loadConfig();
  logger.info(
    `Khởi động Dev Tech Radar (${config.dryRun ? 'CHẾ ĐỘ DRY-RUN' : 'CHẾ ĐỘ PRODUCTION'})...`
  );

  const { raw: rawHistory, seenUrls } = await loadHistory(config.historyFilePath);
  logger.info(`Đã tải lịch sử: ${seenUrls.size} URL đã gửi trước đó.`);

  const { sections, allNewItems, failedSources } = await collectAllNews(ALL_SOURCES, seenUrls);

  if (allNewItems.length === 0) {
    if (failedSources.length === ALL_SOURCES.length) {
      throw new Error('Tất cả các nguồn tin đều gặp lỗi, không thể tạo bản tin.');
    }
    logger.info('✅ Không có tin mới nào chưa gửi hôm nay. Kết thúc.');
    return;
  }

  logger.info(`Tổng cộng ${allNewItems.length} tin mới từ ${sections.length} nguồn.`);

  const digest = await summarizeWithGemini(allNewItems, {
    apiKey: config.geminiApiKey,
    preferredModel: config.geminiModel,
    dryRun: config.dryRun,
  });

  const dateStr = formatVietnamDate();
  const messages = formatDigestMessages(sections, digest, dateStr);
  logger.info(`Đã định dạng xong ${messages.length} tin nhắn Telegram HTML.`);

  if (config.dryRun) {
    console.log('\n==================== DRY-RUN PREVIEW ====================');
    messages.forEach((msg, index) => {
      console.log(`\n--- Tin nhắn ${index + 1}/${messages.length} (${msg.length} ký tự) ---\n`);
      console.log(msg);
    });
    console.log('\n=========================================================\n');
    logger.success(
      'Hoàn tất dry-run: KHÔNG gửi Telegram và KHÔNG ghi đè sent_history.json.'
    );
    return;
  }

  await sendTelegramMessages(messages, {
    botToken: config.telegramBotToken!,
    chatId: config.telegramChatId!,
    threadId: config.telegramThreadId,
  });

  await saveHistory(
    config.historyFilePath,
    rawHistory,
    allNewItems,
    config.maxHistoryEntries
  );
  logger.success(
    `Đã lưu thêm ${allNewItems.length} URL mới vào ${config.historyFilePath}. Hoàn tất!`
  );
}

main().catch((err) => {
  logger.error('Dev Tech Radar gặp lỗi nghiêm trọng', err);
  process.exitCode = 1;
});
