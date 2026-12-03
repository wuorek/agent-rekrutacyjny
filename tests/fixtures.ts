import type { Fact } from "@/lib/facts";
import type { AgentAnswer } from "@/lib/agent/validate";

export const facts: Fact[] = [{
  id: "profile.summary",
  category: "profile",
  pl: "W przykładzie Bartosz pisze w TypeScript.",
  en: "In this fixture Bartosz writes TypeScript.",
  source: "Test fixture",
}];

export const answer: AgentAnswer = {
  status: "answered",
  answer: facts[0].pl,
  confidence: "high",
  sources: [facts[0].id],
  suggest_meeting: false,
};

export const usage = { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 };

export function request(path: string, method = "GET", payload?: unknown, headers: HeadersInit = {}) {
  const origin = "https://example.test";
  return new Request(new URL(path, origin), {
    method,
    headers: { origin, "content-type": "application/json", ...headers },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}
