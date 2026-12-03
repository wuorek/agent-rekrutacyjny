import { readFileSync } from "node:fs";
import { z } from "zod";

export const language = z.enum(["pl", "en"]);
export type Language = z.infer<typeof language>;
const field = z.string().min(1);
const fact = z.object({ id: field, category: field, pl: field, en: field, source: field });
const schema = z.array(fact).min(1).refine(items => new Set(items.map(item => item.id)).size === items.length);
export type Fact = z.infer<typeof fact>;

let cached: Fact[] | undefined;

export function getFacts() {
  if (!cached) {
    const data: unknown = JSON.parse(readFileSync(process.env.FACTS_PATH || "data/knowledge/facts.json", "utf8"));
    const result = schema.safeParse(data);
    if (!result.success) {
      throw new Error("Invalid knowledge base");
    }
    cached = result.data;
  }
  return cached;
}

export function setFactsForTests(facts?: Fact[]) {
  cached = facts;
}

const profileIds = new Set([
  "profile.summary", "skills.languages", "skills.ai-llm", "skills.backend", "skills.integrations",
  "proj.twojaflota.overview", "proj.callcenter", "proj.jarvis", "contact.channels",
  "compensation.expectation", "availability.notice",
]);

export function profileFacts(lang: Language) {
  return getFacts().filter(fact => profileIds.has(fact.id))
    .map(fact => ({ id: fact.id, category: fact.category, text: fact[lang] }));
}
