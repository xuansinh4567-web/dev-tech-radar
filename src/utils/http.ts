export const DEFAULT_USER_AGENT =
  'nodejs:dev-tech-radar:v1.0.0 (https://github.com/dev-tech-radar)';

export class HttpError extends Error {
  readonly status: number;
  readonly url: string;
  readonly retryAfterSeconds?: number;

  constructor(status: number, statusText: string, url: string, retryAfterSeconds?: number) {
    super(`HTTP ${status} ${statusText} (${url})`);
    this.name = 'HttpError';
    this.status = status;
    this.url = url;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface FetchRequestOptions extends RequestInit {
  timeoutMs?: number;
  retries?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseRetryAfter(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const seconds = Number(headerValue.trim());
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

interface NetworkErrorLike {
  code?: string;
  address?: string;
  port?: number;
  message?: string;
  errors?: NetworkErrorLike[];
}

export function formatFetchError(err: unknown, url: string): Error {
  if (err instanceof HttpError) return err;

  const baseMsg = err instanceof Error ? err.message : String(err);
  const cause = (err as { cause?: NetworkErrorLike } | null)?.cause;

  if (!cause) {
    return new Error(`${baseMsg} (${url})`);
  }

  const details: string[] = [];
  const innerList = Array.isArray(cause.errors) ? cause.errors : [cause];
  for (const item of innerList) {
    const endpoint = item.address && item.port ? `${item.address}:${item.port}` : '';
    const part = [item.code, endpoint].filter(Boolean).join(' ') || item.message || '';
    if (part && !details.includes(part)) {
      details.push(part);
    }
  }

  const detailStr = details.length > 0 ? ` [${details.join(', ')}]` : '';
  return new Error(`${baseMsg}${detailStr} (${url})`, { cause: err });
}

async function fetchWithRetry(url: string, options: FetchRequestOptions = {}): Promise<Response> {
  const { timeoutMs = 15_000, retries = 2, headers, ...init } = options;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const mergedHeaders = new Headers(headers);
      if (!mergedHeaders.has('User-Agent')) {
        mergedHeaders.set('User-Agent', DEFAULT_USER_AGENT);
      }

      const response = await fetch(url, {
        ...init,
        headers: mergedHeaders,
        signal: AbortSignal.timeout(timeoutMs),
      });

      if (!response.ok) {
        const retryAfter = parseRetryAfter(response.headers.get('retry-after'));
        const err = new HttpError(response.status, response.statusText, url, retryAfter);
        if (isRetryableStatus(response.status) && attempt < retries) {
          const delayMs = retryAfter ? Math.min(retryAfter * 1000, 10_000) : 800 * 2 ** attempt;
          await sleep(delayMs);
          continue;
        }
        throw err;
      }

      return response;
    } catch (err) {
      lastError = err;
      // Do not stall on non-HTTP errors such as ECONNREFUSED, DNS errors, or client 4xx.
      if (err instanceof HttpError) {
        if (!isRetryableStatus(err.status) || attempt >= retries) {
          throw err;
        }
      } else {
        throw formatFetchError(err, url);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchText(url: string, options?: FetchRequestOptions): Promise<string> {
  const response = await fetchWithRetry(url, options);
  return response.text();
}

export async function fetchJson<T>(url: string, options?: FetchRequestOptions): Promise<T> {
  const response = await fetchWithRetry(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...options?.headers,
    },
  });
  return (await response.json()) as T;
}
