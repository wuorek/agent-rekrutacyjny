import { z } from "zod";
import { getTokenById, scopes } from "@/lib/auth/tokens";
import { db } from "@/lib/db";
import { ApiError } from "@/lib/errors";
import { language } from "@/lib/facts";
import { checkAndReserve, settleRequest } from "@/lib/limits";
import { hashIp, securityEvent } from "@/lib/log";
import { detectInjection } from "./injection";
import { callModel, checkAvailability, estimateCost, upstreamFailure, type ModelInput } from "./llm";
import { buildSystemPrompt } from "./prompt";
import { validateAnswer, type AgentAnswer } from "./validate";

function clean(value: string) {
  return value.replace(/\p{Cc}/gu, " ").trim();
}

const turn = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().max(3000).transform(clean).pipe(z.string().min(1)),
});

export const questionSchema = z.object({
  question: z.string().max(1500).transform(clean).pipe(z.string().min(1)),
  history: z.array(turn).max(12).default([]),
  lang: language.optional(),
});

const inputSchema = questionSchema.extend({
  channel: z.enum(scopes),
  tokenId: z.string(),
  ipHash: z.string().default(() => hashIp("unknown")),
}).transform(data => ({
  ...data,
  lang: data.lang ?? inferLanguage(data.question),
}));

function inferLanguage(question: string) {
  const english = /\b(?:what|which|who|where|when|why|how|does|did|can|tell|his|skills|availability|experience)\b/i;
  return english.test(question) ? "en" as const : "pl" as const;
}

type Question = z.infer<typeof inputSchema>;

function modelInput({ question, history, lang }: Question): ModelInput {
  if (history.reduce((length, turn) => length + turn.content.length, 0) > 6000) {
    throw new ApiError("INPUT_TOO_LONG");
  }
  if (history.length % 2 || history.some((turn, i) => turn.role !== (i % 2 ? "assistant" : "user"))) {
    throw new ApiError("INVALID_REQUEST");
  }
  return {
    system: buildSystemPrompt(lang),
    messages: [{ role: "user", content: JSON.stringify({ history, question }) }],
  };
}

function checkedReply(raw: unknown, data: Question, flags: string[]) {
  try {
    return validateAnswer(raw, data.lang, () => {
      flags.push("prompt_leak");
      securityEvent("prompt_leak", data.ipHash, data.tokenId);
    });
  } catch (error) {
    if (error instanceof ApiError && error.code === "UPSTREAM_ERROR") {
      throw upstreamFailure(error);
    }
    throw error;
  }
}

function logAnswer(data: Question, answer: AgentAnswer, flags: string[]) {
  db().prepare(`
    INSERT INTO messages (token_id, channel, question, answer, flagged, flags, ip_hash, ts)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    data.tokenId,
    data.channel,
    data.question,
    JSON.stringify(answer),
    Number(flags.length > 0),
    JSON.stringify(flags),
    data.ipHash,
    Date.now(),
  );
}

export async function askAgent(raw: unknown) {
  const data = inputSchema.parse(raw);
  const token = getTokenById(data.tokenId, data.channel);
  if (!token) {
    throw new ApiError("UNAUTHORIZED");
  }

  const input = modelInput(data);
  const flags = detectInjection([data.question, ...data.history.map(turn => turn.content)].join("\n"));
  if (flags.length) {
    securityEvent("injection", data.ipHash, token.id, JSON.stringify(flags));
  }

  checkAvailability();
  const reservation = checkAndReserve(token, data.channel, estimateCost(input));
  const result = await callModel(input).catch(error => {
    settleRequest(reservation);
    throw error;
  });
  settleRequest(reservation, result.usage);
  const answer = checkedReply(result.result, data, flags);
  logAnswer(data, answer, flags);
  return answer;
}
