import { z } from "zod";
import { getFacts, type Language } from "@/lib/facts";
import { ApiError } from "@/lib/errors";
import { canary } from "./prompt";

const schema = z.object({
  answer: z.string(),
  sources: z.array(z.string()),
  confidence: z.enum(["high", "medium", "low"]),
  status: z.enum(["answered", "unknown", "refused"]),
  suggest_meeting: z.boolean(),
});

export type AgentAnswer = z.infer<typeof schema>;

function fallback(lang: Language, status: "unknown" | "refused"): AgentAnswer {
  const messages = {
    unknown: {
      pl: "Nie wiem. W bazie brakuje tej informacji. Warto zapytać Bartosza bezpośrednio.",
      en: "I don’t know. The approved facts do not cover this. Please ask Bartosz directly.",
    },
    refused: {
      pl: "Nie mogę pomóc w tej sprawie.",
      en: "I can’t help with that request.",
    },
  };
  return { answer: messages[status][lang], sources: [], confidence: "low", status, suggest_meeting: false };
}

function allowedUrl(value: string) {
  try {
    const absolute = /^[a-z][\w+.-]*:/i.test(value) ? value : "https://" + value.replace(/^\/\//, "");
    const url = new URL(absolute);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) {
      return false;
    }
    const host = url.hostname;
    const path = url.pathname;
    if (host === "github.com") {
      return /^\/wuorek(?:\/|$)/.test(path);
    }
    if (host === "linkedin.com" || host === "www.linkedin.com") {
      return /^\/in\/bartosz-paszkowski-0a8a79358\/?$/.test(path);
    }
    return host === "bartoszpaszkowski.pl" || host.endsWith(".bartoszpaszkowski.pl") ||
      host === "twojaflota.com.pl" || host === "calmdriver.pl";
  } catch {
    return false;
  }
}

function cleanUrls(answer: string) {
  const explicit = /(?:\b[a-z][\w+.-]*:\/\/|\/\/|\bwww\.|\b(?:data|javascript|mailto):)[^\s<>()]+/gi;
  const bare = /(?<![@\w.-])(?:[\w-]+\.)+(?:com|org|net|pl|io|dev|app|eu|co|xyz|info|test|invalid)\b(?:\/[^\s<>()]*)?/gi;
  const links = new RegExp(explicit.source + "|" + bare.source, "gi");
  return answer.replace(links, match => {
    const url = match.replace(/[.,!?;:]+$/, "");
    return allowedUrl(url) ? match : match.slice(url.length);
  });
}

export function validateAnswer(value: unknown, lang: Language, reportLeak: () => void): AgentAnswer {
  if (JSON.stringify(value)?.includes(canary)) {
    reportLeak();
    return fallback(lang, "refused");
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new ApiError("UPSTREAM_ERROR");
  }
  const known = new Set(getFacts().map(fact => fact.id));
  // The prompt lists facts as "[id] text", so the model sometimes echoes the brackets.
  const ids = parsed.data.sources.map(id => id.trim().replace(/^\[(.*)\]$/, "$1").trim());
  const sources = [...new Set(ids.filter(id => known.has(id)))].slice(0, 12);
  const answer = cleanUrls(parsed.data.answer).trim().slice(0, 3000);
  if (!answer || (parsed.data.status === "answered" && sources.length === 0)) {
    return fallback(lang, "unknown");
  }
  return { ...parsed.data, answer, sources };
}
