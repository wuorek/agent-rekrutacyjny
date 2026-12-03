import { randomUUID } from "node:crypto";
import { z } from "zod";
import { askAgent } from "@/lib/agent";
import type { Token } from "@/lib/auth";
import { config } from "@/lib/config";
import { ApiError, mapError, type ErrorCode } from "@/lib/errors";
import { auditError, body } from "@/lib/http";
import { requestIpHash } from "@/lib/log";

const maxQuestionLength = 1500;

const envelope = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number()]),
  method: z.string(),
  params: z.unknown().optional(),
});

const sendParams = z.looseObject({
  message: z.looseObject({
    role: z.literal("user"),
    parts: z.array(z.looseObject({ kind: z.string(), text: z.string().optional() })).min(1).max(50),
  }),
});

type RpcId = string | number | null;

const parseError = -32700;
const invalidRequest = -32600;
const methodNotFound = -32601;
const invalidParams = -32602;
const internalError = -32603;

// Application errors use the implementation-defined range -32000..-32099. data.code carries the REST code.
const applicationCodes: Partial<Record<ErrorCode, number>> = {
  RATE_LIMITED: -32029,
  BUDGET_EXCEEDED: -32030,
  LLM_PAUSED: -32031,
  LLM_UNAVAILABLE: -32032,
  UPSTREAM_ERROR: -32033,
  INVALID_REQUEST: invalidParams,
  INPUT_TOO_LONG: invalidParams,
};

function rpcError(id: RpcId, code: number, message: string, data?: Record<string, unknown>) {
  return Response.json({ jsonrpc: "2.0", id, error: { code, message, ...(data && { data }) } });
}

function requestId(payload: unknown): RpcId {
  const id = typeof payload === "object" && payload !== null && "id" in payload ? payload.id : null;
  return typeof id === "string" || typeof id === "number" ? id : null;
}

async function readPayload(request: Request) {
  try {
    return { payload: await body(request) };
  } catch (error) {
    const tooLong = error instanceof ApiError && error.code === "INPUT_TOO_LONG";
    return { failure: tooLong ? rpcError(null, invalidRequest, "Request too large.") : rpcError(null, parseError, "Parse error.") };
  }
}

export async function a2aResponse(request: Request, token: Token) {
  const { payload, failure } = await readPayload(request);
  if (failure) {
    return failure;
  }
  const call = envelope.safeParse(payload);
  if (!call.success) {
    return rpcError(requestId(payload), invalidRequest, "Invalid request.");
  }
  const { id, method, params } = call.data;
  if (method !== "message/send") {
    return rpcError(id, methodNotFound, "Method not found.");
  }

  const input = sendParams.safeParse(params);
  const text = input.success
    ? input.data.message.parts.flatMap(part => part.kind === "text" && part.text ? [part.text] : []).join("\n")
    : "";
  if (!text.trim()) {
    return rpcError(id, invalidParams, "message.parts must contain a text part.", { code: "INVALID_REQUEST" });
  }
  if (text.length > maxQuestionLength) {
    return rpcError(id, invalidParams, "The text exceeds the allowed length.", { code: "INPUT_TOO_LONG" });
  }

  try {
    const answer = await askAgent({ question: text, tokenId: token.id, channel: "a2a", ipHash: requestIpHash(request) });
    return Response.json({
      jsonrpc: "2.0",
      id,
      result: {
        kind: "message",
        role: "agent",
        messageId: randomUUID(),
        parts: [
          { kind: "text", text: answer.answer },
          {
            kind: "data",
            data: {
              status: answer.status,
              sources: answer.sources,
              confidence: answer.confidence,
              suggest_meeting: answer.suggest_meeting,
            },
          },
        ],
      },
    });
  } catch (cause) {
    const error = mapError(cause);
    if (error.status === 401 || error.status === 403) {
      throw error;
    }
    auditError(error, requestIpHash(request), "a2a.message");
    return rpcError(id, applicationCodes[error.code] ?? internalError, error.message, { code: error.code });
  }
}

export function agentCard() {
  const baseUrl = config().PUBLIC_BASE_URL;
  return {
    protocolVersion: "0.3.0",
    name: "Bartosz Paszkowski — recruiting agent",
    description: "Answers recruitment questions about Bartosz Paszkowski (experience, projects, skills, limitations, " +
      "availability, expectations) from an approved fact base, cites source IDs and says when it does not know.",
    url: new URL("/api/a2a", baseUrl).href,
    preferredTransport: "JSONRPC",
    version: "1.0.0",
    documentationUrl: new URL("/docs", baseUrl).href,
    capabilities: { streaming: false, pushNotifications: false, stateTransitionHistory: false },
    securitySchemes: {
      bearer: { type: "http", scheme: "bearer", description: "Access token issued by Bartosz (bp_…) with the a2a scope." },
    },
    security: [{ bearer: [] }],
    defaultInputModes: ["text/plain", "application/json"],
    defaultOutputModes: ["text/plain", "application/json"],
    skills: [
      {
        id: "ask-about-candidate",
        name: "Questions about the candidate",
        description: "Answers questions about Bartosz's experience, projects, skills and limitations with source IDs.",
        tags: ["recruitment", "cv", "candidate"],
        examples: ["Which projects has Bartosz delivered?", "Z jakimi modelami LLM pracował Bartosz?"],
      },
      {
        id: "candidate-profile",
        name: "Candidate profile",
        description: "Summarises role, stack, projects, contact channels, compensation expectation and availability.",
        tags: ["profile", "availability", "compensation"],
        examples: ["Give me a short profile of Bartosz.", "Kiedy Bartosz może zacząć pracę?"],
      },
      {
        id: "book-a-call",
        name: "Booking a call",
        description: "Explains how to arrange a call. The request itself is sent with POST /api/v1/meeting/request " +
          "or the request_meeting MCP tool, and Bartosz confirms it by e-mail.",
        tags: ["meeting", "scheduling"],
        examples: ["How can I book a call with Bartosz?"],
      },
    ],
  };
}
