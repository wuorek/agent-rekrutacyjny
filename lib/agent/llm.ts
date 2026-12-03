import Anthropic from "@anthropic-ai/sdk";
import { config } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import type { TokenUsage } from "@/lib/limits";

export interface ModelInput {
  system: Anthropic.TextBlockParam[];
  messages: Anthropic.MessageParam[];
}

export interface LlmClient {
  answer(input: ModelInput): Promise<{ result: unknown; usage: TokenUsage }>;
}

const answerTool: Anthropic.Tool = {
  name: "answer",
  description: "Answer the recruitment question with evidence from approved facts.",
  input_schema: {
    type: "object",
    properties: {
      answer: { type: "string" },
      sources: { type: "array", items: { type: "string" }, description: "Fact IDs without brackets, e.g. contact.channels" },
      confidence: { type: "string", enum: ["high", "medium", "low"] },
      status: { type: "string", enum: ["answered", "unknown", "refused"] },
      suggest_meeting: { type: "boolean" },
    },
    required: ["answer", "sources", "confidence", "status", "suggest_meeting"],
    additionalProperties: false,
  },
};

const maxOutputTokens = 700;

export function estimateCost(input: ModelInput) {
  const prices = config();
  // UTF-8 bytes conservatively bound text tokens; include the tool schema and message framing.
  const bytes = Buffer.byteLength(JSON.stringify([input, answerTool]), "utf8") + 256;
  const inputPrice = Math.max(prices.MODEL_INPUT_USD_PER_MILLION,
    prices.MODEL_CACHE_READ_USD_PER_MILLION, prices.MODEL_CACHE_WRITE_USD_PER_MILLION);
  return (bytes * inputPrice + maxOutputTokens * prices.MODEL_OUTPUT_USD_PER_MILLION) / 1_000_000;
}

class ClaudeClient implements LlmClient {
  private sdk?: Anthropic;

  async answer(input: ModelInput) {
    this.sdk ??= new Anthropic({
      apiKey: config().ANTHROPIC_API_KEY,
      timeout: 20_000,
      maxRetries: 2,
      logLevel: "off",
    });
    const response = await this.sdk.messages.create({
      ...input,
      model: config().ANTHROPIC_MODEL,
      max_tokens: maxOutputTokens,
      tools: [answerTool],
      tool_choice: { type: "tool", name: "answer", disable_parallel_tool_use: true },
    }, { signal: AbortSignal.timeout(75_000) });
    const tool = response.content.find(block => block.type === "tool_use" && block.name === "answer");
    return {
      result: tool?.type === "tool_use" ? tool.input : undefined,
      usage: {
        input: response.usage.input_tokens,
        output: response.usage.output_tokens,
        cacheRead: response.usage.cache_read_input_tokens ?? 0,
        cacheWrite: response.usage.cache_creation_input_tokens ?? 0,
      },
    };
  }
}

interface Breaker {
  failures: number[];
  openUntil: number;
}

const processState = globalThis as typeof globalThis & { recruitmentBreaker?: Breaker };
const breaker = processState.recruitmentBreaker ??= { failures: [], openUntil: 0 } as Breaker;
let client: LlmClient = new ClaudeClient();

export function checkAvailability() {
  if (breaker.openUntil > Date.now()) {
    throw new ApiError("LLM_UNAVAILABLE");
  }
}

export function upstreamFailure(cause: unknown) {
  const now = Date.now();
  breaker.failures = breaker.failures.filter(ts => ts > now - 60_000);
  breaker.failures.push(now);
  if (breaker.failures.length >= 5) {
    breaker.openUntil = now + 60_000;
  }
  return new ApiError("UPSTREAM_ERROR", { cause });
}

export async function callModel(input: ModelInput) {
  try {
    return await client.answer(input);
  } catch (cause) {
    throw upstreamFailure(cause);
  }
}

export function setLlmClientForTests(value?: LlmClient) {
  client = value ?? new ClaudeClient();
  breaker.failures = [];
  breaker.openUntil = 0;
}
