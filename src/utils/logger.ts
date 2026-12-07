function timestamp(): string {
  return new Date().toISOString();
}

export const logger = {
  info(message: string): void {
    console.log(`[${timestamp()}] [INFO] ${message}`);
  },
  success(message: string): void {
    console.log(`[${timestamp()}] [OK] ${message}`);
  },
  warn(message: string): void {
    console.warn(`[${timestamp()}] [WARN] ${message}`);
  },
  error(message: string, err?: unknown): void {
    const detail = err instanceof Error ? `: ${err.message}` : err ? `: ${String(err)}` : '';
    console.error(`[${timestamp()}] [ERROR] ${message}${detail}`);
  },
};
