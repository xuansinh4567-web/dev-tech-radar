import type { NewsItemCandidate, NewsSource } from '../types.js';
import { fetchJson } from '../utils/http.js';

interface GitHubRepo {
  full_name: string;
  name: string;
  html_url: string;
  description: string | null;
  stargazers_count: number;
  language: string | null;
  topics?: string[];
  created_at: string;
  fork: boolean;
  archived?: boolean;
}

interface GitHubSearchResponse {
  total_count: number;
  items: GitHubRepo[];
}

const AI_WEB_DEVTOOLS_PATTERNS: RegExp[] = [
  // AI / Agents / ML
  /\b(ai|llm|llms|gpt|agent|agents|agentic|rag|mcp|openai|anthropic|claude|gemini|ollama|vllm|llama|diffusion|transformer|embedding|embeddings|inference|multimodal|prompt|copilot|codex|ml|nlp|ocr|asr|tts)\b/i,
  /\b(machine-learning|deep-learning|artificial-intelligence|ai-agents|ai-agent|model-context-protocol|skills?)\b/i,
  // Web Dev
  /\b(web|webapp|frontend|backend|fullstack|react|nextjs|next\.js|vue|nuxt|svelte|astro|tailwind|css|shadcn|ui|ux|browser|graphql|trpc|hono|fastify|nestjs|wasm|webassembly|vite|bun|deno|nodejs|node\.js|typescript|javascript|html|dom|ssr|api)\b/i,
  // DevTools & Infra
  /\b(devtool|devtools|developer-tools?|cli|tui|terminal|sdk|ide|neovim|vscode|editor|compiler|linter|formatter|debugger|profiler|benchmark|testing|docker|container|kubernetes|k8s|terraform|devops|git|database|postgres|postgresql|sqlite|redis|orm|monitoring|observability|telemetry|proxy|gateway|auth|security|sandbox|automation|workflow|crawler|scraper|parser|runtime|framework)\b/i,
];

function isTargetTechRepo(repo: GitHubRepo): boolean {
  const haystack = [
    ...(repo.topics ?? []),
    repo.name,
    repo.description ?? '',
    repo.language ?? '',
  ]
    .join(' ')
    .toLowerCase();

  return AI_WEB_DEVTOOLS_PATTERNS.some((pattern) => pattern.test(haystack));
}

function calcStarsPerDay(repo: GitHubRepo, nowMs: number): number {
  const createdMs = Date.parse(repo.created_at);
  const ageDays = Number.isFinite(createdMs)
    ? Math.max(1, (nowMs - createdMs) / 86_400_000)
    : 1;
  return repo.stargazers_count / ageDays;
}

export function createGitHubSource(githubToken?: string): NewsSource {
  return {
    id: 'github',
    label: 'GitHub Trending (AI, Web Dev, DevTools)',
    emoji: '🐙',
    maxItems: 4,

    async fetchCandidates(): Promise<NewsItemCandidate[]> {
      const nowMs = Date.now();
      const sevenDaysAgo = new Date(nowMs - 7 * 86_400_000).toISOString().slice(0, 10);
      const query = encodeURIComponent(`created:>=${sevenDaysAgo} stars:>15`);
      const url = `https://api.github.com/search/repositories?q=${query}&sort=stars&order=desc&per_page=60`;

      const token = githubToken ?? process.env.GITHUB_TOKEN?.trim();
      const headers: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const data = await fetchJson<GitHubSearchResponse>(url, { headers });
      const activeRepos = (data.items ?? []).filter((repo) => !repo.fork && !repo.archived);

      const matched = activeRepos.filter(isTargetTechRepo);
      const fallback = activeRepos.filter((repo) => !matched.includes(repo));
      const pool = matched.length >= 10 ? matched : [...matched, ...fallback];

      const sorted = [...pool].sort((a, b) => {
        const velDiff = calcStarsPerDay(b, nowMs) - calcStarsPerDay(a, nowMs);
        if (Math.abs(velDiff) > 0.1) return velDiff;
        return b.stargazers_count - a.stargazers_count;
      });

      return sorted.map((repo): NewsItemCandidate => {
        const starsPerDay = Math.round(calcStarsPerDay(repo, nowMs));
        const descParts: string[] = [];
        if (repo.description) descParts.push(repo.description.trim());
        if (repo.topics && repo.topics.length > 0) {
          descParts.push(`Topics: ${repo.topics.slice(0, 6).join(', ')}`);
        }

        const langBadge = repo.language ? ` • ${repo.language}` : '';
        return {
          source: 'github',
          sourceLabel: 'GitHub Trending',
          title: repo.full_name,
          url: repo.html_url,
          description: descParts.join(' | ') || 'Repository mới tạo nổi bật trên GitHub.',
          metrics: `⭐ ${repo.stargazers_count.toLocaleString('en-US')} (+~${starsPerDay.toLocaleString('en-US')}/ngày)${langBadge}`,
          publishedAt: repo.created_at,
        };
      });
    },
  };
}

export const githubSource = createGitHubSource();
