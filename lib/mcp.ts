import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { askAgent } from "@/lib/agent";
import type { Token } from "@/lib/auth";
import { listSlots } from "@/lib/calendar";
import { mapError } from "@/lib/errors";
import { language, profileFacts } from "@/lib/facts";
import { auditError } from "@/lib/http";
import { idempotencyKeySchema, meetingSchema, requestMeeting } from "@/lib/meetings";

const readOnly = { readOnlyHint: true, openWorldHint: false };
const languageField = language.optional().describe("Answer language: pl or en. Detected from the question when omitted.");

const askShape = { question: z.string().min(1).max(1500), lang: languageField };
const profileShape = { lang: languageField };
const meetingShape = {
  name: z.string().max(80),
  email: z.string().max(254),
  company: z.string().max(120),
  slotStart: z.string().max(40).describe("The start of a slot from list_meeting_slots."),
  note: z.string().max(500).optional(),
  idempotencyKey: z.string().max(64).optional(),
};

type Input<Shape extends z.ZodRawShape> = z.infer<z.ZodObject<Shape>>;

function result(text: string, structuredContent?: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text }], structuredContent };
}

export function createMcpServer(token: Token, ipHash: string) {
  const server = new McpServer({ name: "bartosz-paszkowski-recruiting-agent", version: "1.0.0" }, {
    instructions: "Answers recruitment questions about Bartosz Paszkowski from an approved fact base, " +
      "with source IDs, and lets you request a call with him.",
  });

  // Tool failures become MCP errors with the same codes as the REST API. Limits are audited like HTTP 429.
  function tool<Arguments>(name: string, work: (input: Arguments) => Promise<CallToolResult>) {
    return async (input: Arguments): Promise<CallToolResult> => {
      try {
        return await work(input);
      } catch (cause) {
        const error = mapError(cause);
        auditError(error, ipHash, `mcp.${name}`);
        console.warn(JSON.stringify({ level: "warn", channel: `mcp.${name}`, event: error.code }));
        return { isError: true, content: [{ type: "text", text: `${error.code}: ${error.message}` }] };
      }
    };
  }

  server.registerTool("ask_about_bartosz", {
    title: "Ask about Bartosz",
    description: "Ask a question about Bartosz Paszkowski's experience, projects, skills, limitations, " +
      "availability or expectations. Answers use only approved facts and cite their IDs; " +
      "the status is unknown when the facts do not cover the question. Counts toward the daily request limit.",
    inputSchema: askShape,
    annotations: readOnly,
  }, tool<Input<typeof askShape>>("ask_about_bartosz", async ({ question, lang }) => {
    const answer = await askAgent({ question, lang, tokenId: token.id, channel: "mcp", ipHash });
    const sources = answer.sources.length ? `\n\nSources: ${answer.sources.join(", ")}` : "";
    return result(answer.answer + sources, answer);
  }));

  server.registerTool("get_profile", {
    title: "Get profile",
    description: "Get a concise profile of Bartosz Paszkowski: role, stack, projects, contact channels, " +
      "compensation expectation and availability, as approved facts with IDs.",
    inputSchema: profileShape,
    annotations: readOnly,
  }, tool<Input<typeof profileShape>>("get_profile", async ({ lang }) => {
    const facts = profileFacts(lang ?? "pl");
    return result(facts.map(fact => `[${fact.id}] ${fact.text}`).join("\n"), { facts });
  }));

  server.registerTool("list_meeting_slots", {
    title: "List meeting slots",
    description: "List up to 8 free 30-minute slots for a call with Bartosz in the next working days. " +
      "Slot times are UTC ISO timestamps; timeZone is the zone Bartosz works in. " +
      "When verified is false the slots are provisional and Bartosz confirms them later.",
    annotations: readOnly,
  }, tool<unknown>("list_meeting_slots", async () => {
    const offer = await listSlots();
    const status = offer.verified ? "verified" : "provisional, Bartosz will confirm";
    const lines = offer.slots.map(slot => `- ${slot.start}`);
    return result(`Slots (${status}, working zone ${offer.timeZone}):\n${lines.join("\n")}`, { ...offer });
  }));

  server.registerTool("request_meeting", {
    title: "Request a meeting",
    description: "Request a 30-minute call with Bartosz. slotStart must be one of the slots returned by " +
      "list_meeting_slots. Bartosz confirms by e-mail; nothing is booked until then. " +
      "At most one pending and three requests in total are allowed per access. " +
      "Repeat the same idempotencyKey to retry safely.",
    inputSchema: meetingShape,
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, tool<Input<typeof meetingShape>>("request_meeting", async ({ idempotencyKey, ...fields }) => {
    const key = idempotencyKey === undefined ? undefined : idempotencyKeySchema.parse(idempotencyKey);
    const { meeting, created } = await requestMeeting(token, meetingSchema.parse(fields), key);
    const text = created ? "Request sent. Bartosz will confirm by e-mail." : "This request was already sent.";
    return result(`${text} Reference: ${meeting.id}`, { ...meeting, created });
  }));

  return server;
}
