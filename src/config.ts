import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { logger } from './utils/logger.js';

export interface AppConfig {
  geminiApiKey?: string;
  geminiModel?: string;
  telegramBotToken?: string;
  telegramChatId?: string;
  telegramThreadId?: string;
  githubToken?: string;
  historyFilePath: string;
  maxHistoryEntries: number;
  dryRun: boolean;
}

function readOptionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value && value.length > 0 ? value : undefined;
}

function requireEnv(name: string): string {
  const value = readOptionalEnv(name);
  if (!value) {
    throw new Error(
      `Thiếu biến môi trường bắt buộc "${name}". Vui lòng kiểm tra file .env hoặc GitHub Secrets.`
    );
  }
  return value;
}

function isRecognizedGenAiKey(key: string): boolean {
  return key.startsWith('AIza') || key.startsWith('AQ.');
}

export function loadConfig(argv: string[] = process.argv.slice(2)): AppConfig {
  const envFilePath = path.resolve(process.cwd(), '.env');
  const hasDotEnv = fs.existsSync(envFilePath);

  // Override pre-existing OS env vars (e.g. a non-AI-Studio GEMINI_API_KEY in Windows) with .env
  if (hasDotEnv) {
    dotenv.config({ path: envFilePath, override: true });
  }

  const dryRun =
    argv.includes('--dry-run') || process.env.DRY_RUN?.trim().toLowerCase() === 'true';

  let geminiApiKey = dryRun ? readOptionalEnv('GEMINI_API_KEY') : requireEnv('GEMINI_API_KEY');

  if (!hasDotEnv && !process.env.GITHUB_ACTIONS) {
    const osKey = readOptionalEnv('GEMINI_API_KEY');
    if (osKey && !isRecognizedGenAiKey(osKey)) {
      logger.warn(
        'Chưa có file .env! Phát hiện biến GEMINI_API_KEY có sẵn trong Windows không đúng định dạng key Gemini ("AIza..." hoặc "AQ...."). Hãy tạo file .env từ .env.example và điền key hợp lệ.'
      );
      if (dryRun) {
        geminiApiKey = undefined;
      }
    }
  }

  const telegramBotToken = dryRun
    ? readOptionalEnv('TELEGRAM_BOT_TOKEN')
    : requireEnv('TELEGRAM_BOT_TOKEN');
  const telegramChatId = dryRun
    ? readOptionalEnv('TELEGRAM_CHAT_ID')
    : requireEnv('TELEGRAM_CHAT_ID');

  return {
    geminiApiKey,
    geminiModel: readOptionalEnv('GEMINI_MODEL'),
    telegramBotToken,
    telegramChatId,
    telegramThreadId: readOptionalEnv('TELEGRAM_THREAD_ID'),
    githubToken: readOptionalEnv('GITHUB_TOKEN'),
    historyFilePath: path.resolve(process.cwd(), 'sent_history.json'),
    maxHistoryEntries: 5000,
    dryRun,
  };
}
