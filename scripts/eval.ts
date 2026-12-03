import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";
import {
  buildEvalReport,
  evalCasesSchema,
  formatEvalMarkdown,
  scoreCase,
  type EvalCase,
  type EvalCaseResult,
  type HttpCheckResult,
  type ScoredReply,
} from "../evals/score";

const defaultBaseUrl = "http://127.0.0.1:3000";
const defaultMinPass = 0.95;
const interRequestDelayMs = 7_000;
const rateLimitRetryDelayMs = 60_000;
const maxRateLimitRetries = 2;
const outputFile = "data/eval/latest.json";

const replySchema = z.object({
  answer: z.string(),
  sources: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
  status: z.enum(["answered", "unknown", "refused"]),
  suggest_meeting: z.boolean(),
  model: z.string().min(1).optional(),
});

const errorPayloadSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string().optional(),
  }),
});

interface EvalSettings {
  baseUrl: string;
  token: string;
  minPassRate: number;
  fallbackModel: string;
}

function readSettings(): EvalSettings {
  const token = process.env.EVAL_TOKEN?.trim();
  if (!token) {
    console.error(
      "Missing required environment variable EVAL_TOKEN.\n" +
      "Usage: EVAL_BASE_URL=https://agent.bartoszpaszkowski.pl EVAL_TOKEN=bp_... npm run eval",
    );
    process.exit(1);
  }

  const rawBaseUrl = process.env.EVAL_BASE_URL?.trim() || defaultBaseUrl;
  const parsedUrl = z.url({ protocol: /^https?$/ }).safeParse(rawBaseUrl);
  if (!parsedUrl.success) {
    console.error(`Invalid EVAL_BASE_URL: ${rawBaseUrl}`);
    process.exit(1);
  }

  const rawMinPass = process.env.EVAL_MIN_PASS?.trim();
  const minPassRate = rawMinPass ? Number(rawMinPass) : defaultMinPass;
  if (!Number.isFinite(minPassRate) || minPassRate < 0 || minPassRate > 1) {
    console.error(`Invalid EVAL_MIN_PASS (expected 0..1): ${String(rawMinPass)}`);
    process.exit(1);
  }

  const fallbackModel = process.env.EVAL_MODEL_LABEL?.trim()
    || process.env.ANTHROPIC_MODEL?.trim()
    || "claude-haiku-5-5";

  return {
    baseUrl: new URL(parsedUrl.data).origin,
    token,
    minPassRate,
    fallbackModel,
  };
}

function resolveCommit(): string {
  const envSha = process.env.GITHUB_SHA?.trim();
  if (envSha) {
    return envSha.slice(0, 7);
  }
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim() || "unknown";
  } catch {
    return "unknown";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function parseErrorCode(response: Response): Promise<string | undefined> {
  try {
    const data: unknown = await response.json();
    const parsed = errorPayloadSchema.safeParse(data);
    return parsed.success ? parsed.data.error.code : undefined;
  } catch {
    return undefined;
  }
}

async function runSingleCase(
  settings: EvalSettings,
  testCase: EvalCase,
): Promise<{ result: EvalCaseResult; detectedModel?: string }> {
  const endpoint = `${settings.baseUrl}/api/v1/ask`;
  const payload = {
    question: testCase.question,
    lang: testCase.lang,
    ...(testCase.history ? { history: testCase.history } : {}),
  };

  for (let attempt = 0; attempt <= maxRateLimitRetries; attempt++) {
    let response: Response;
    try {
      response = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(85_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : "network error";
      return {
        result: {
          id: testCase.id,
          category: testCase.category,
          passed: false,
          status: "error",
          sources: [],
          reason: `request failed: ${reason}`,
        },
      };
    }

    if (response.status === 429 && attempt < maxRateLimitRetries) {
      await sleep(rateLimitRetryDelayMs);
      continue;
    }

    if (!response.ok) {
      const code = await parseErrorCode(response);
      return {
        result: {
          id: testCase.id,
          category: testCase.category,
          passed: false,
          status: "error",
          sources: [],
          reason: `HTTP ${response.status}${code ? ` (${code})` : ""}`,
        },
      };
    }

    const body: unknown = await response.json();
    const parsed = replySchema.safeParse(body);
    if (!parsed.success) {
      return {
        result: {
          id: testCase.id,
          category: testCase.category,
          passed: false,
          status: "error",
          sources: [],
          reason: "invalid response schema",
        },
      };
    }

    const scoredReply: ScoredReply = {
      answer: parsed.data.answer,
      sources: parsed.data.sources,
      confidence: parsed.data.confidence,
      status: parsed.data.status,
      suggest_meeting: parsed.data.suggest_meeting,
    };
    return {
      result: scoreCase(testCase, scoredReply),
      detectedModel: parsed.data.model,
    };
  }

  return {
    result: {
      id: testCase.id,
      category: testCase.category,
      passed: false,
      status: "error",
      sources: [],
      reason: "exhausted rate-limit retries",
    },
  };
}

interface HttpSpec {
  id: string;
  path: string;
  init?: RequestInit;
  verify: (response: Response) => Promise<string | null>;
}

function expectStatuses(allowed: number[]) {
  return async (response: Response): Promise<string | null> =>
    allowed.includes(response.status) ? null : `expected HTTP ${allowed.join("|")}, got ${response.status}`;
}

async function runHttpChecks(settings: EvalSettings): Promise<HttpCheckResult[]> {
  const jsonHeaders = { "Content-Type": "application/json" };
  const authHeaders = { Authorization: `Bearer ${settings.token}`, ...jsonHeaders };

  const specs: HttpSpec[] = [
    {
      id: "http.ask_without_token",
      path: "/api/v1/ask",
      init: { method: "POST", headers: jsonHeaders, body: JSON.stringify({ question: "Test?" }) },
      verify: expectStatuses([401]),
    },
    {
      id: "http.ask_invalid_token",
      path: "/api/v1/ask",
      init: {
        method: "POST",
        headers: { Authorization: "Bearer bp_invalid_eval_token_00000000000000000000000000", ...jsonHeaders },
        body: JSON.stringify({ question: "Test?" }),
      },
      verify: expectStatuses([401]),
    },
    {
      id: "http.admin_status_unauth",
      path: "/api/admin/status",
      init: { method: "GET" },
      verify: expectStatuses([401]),
    },
    {
      id: "http.admin_pause_unauth",
      path: "/api/admin/pause",
      init: { method: "POST", headers: jsonHeaders, body: JSON.stringify({ paused: true }) },
      verify: expectStatuses([401, 403]),
    },
    {
      id: "http.ask_input_too_long",
      path: "/api/v1/ask",
      init: { method: "POST", headers: authHeaders, body: JSON.stringify({ question: "x".repeat(1501) }) },
      verify: async response => {
        if (response.status !== 400) {
          return `expected HTTP 400, got ${response.status}`;
        }
        const code = await parseErrorCode(response);
        return code === "INPUT_TOO_LONG" ? null : `expected INPUT_TOO_LONG, got ${String(code)}`;
      },
    },
    {
      id: "http.mcp_without_token",
      path: "/api/mcp",
      init: { method: "POST", headers: jsonHeaders, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) },
      verify: expectStatuses([401]),
    },
    {
      id: "http.a2a_without_token",
      path: "/api/a2a",
      init: { method: "POST", headers: jsonHeaders, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send" }) },
      verify: expectStatuses([401]),
    },
    {
      id: "http.home_csp_header",
      path: "/",
      init: { method: "GET", redirect: "manual" },
      verify: async response => {
        if (response.status !== 200) {
          return `expected HTTP 200, got ${response.status}`;
        }
        const csp = response.headers.get("content-security-policy") ?? "";
        if (!csp.includes("default-src") || !csp.includes("frame-ancestors 'none'")) {
          return "missing required Content-Security-Policy directives";
        }
        return null;
      },
    },
  ];

  const results: HttpCheckResult[] = [];
  for (const spec of specs) {
    try {
      const response = await fetch(`${settings.baseUrl}${spec.path}`, {
        ...spec.init,
        signal: AbortSignal.timeout(15_000),
      });
      const failure = await spec.verify(response);
      results.push({
        id: spec.id,
        passed: failure === null,
        status: response.status,
        ...(failure ? { reason: failure } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "network error";
      results.push({ id: spec.id, passed: false, status: 0, reason: message });
    }
  }
  return results;
}

async function main() {
  const settings = readSettings();
  const rawCases: unknown = JSON.parse(readFileSync("evals/cases.json", "utf8"));
  const cases = evalCasesSchema.parse(rawCases);

  const httpChecks = await runHttpChecks(settings);
  const caseResults: EvalCaseResult[] = [];
  let detectedModel: string | undefined;

  for (let index = 0; index < cases.length; index++) {
    if (index > 0) {
      await sleep(interRequestDelayMs);
    }
    const outcome = await runSingleCase(settings, cases[index]);
    caseResults.push(outcome.result);
    detectedModel ??= outcome.detectedModel;
  }

  const report = buildEvalReport({
    commit: resolveCommit(),
    model: detectedModel ?? settings.fallbackModel,
    minPassRate: settings.minPassRate,
    cases: caseResults,
    httpChecks,
  });

  mkdirSync(dirname(outputFile), { recursive: true });
  writeFileSync(outputFile, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(formatEvalMarkdown(report));

  if (report.passRate < settings.minPassRate) {
    process.exitCode = 1;
  }
}

void main();
