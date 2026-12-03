import { config } from "./config";
import { errorCodes } from "./errors";

const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const response = (name: string) => ({ $ref: `#/components/responses/${name}` });
const jsonBody = (schema: object) => ({ "application/json": { schema } });

const requestIdHeader = {
  "X-Request-Id": { description: "Identifier of this request, also written to the server logs.", schema: { type: "string" } },
};

const errorResponses = {
  BadRequest: "The request is invalid, too long or names a slot that is not offered (INVALID_REQUEST, INPUT_TOO_LONG, INVALID_SLOT).",
  Unauthorized: "The Bearer token is missing, invalid, expired, revoked or lacks the api scope (UNAUTHORIZED).",
  BudgetExceeded: "The daily budget is spent (BUDGET_EXCEEDED).",
  TooManyRequests: "A request limit was reached (RATE_LIMITED, MEETING_LIMIT).",
  InternalError: "Unexpected server error (INTERNAL).",
  UpstreamError: "The model service failed (UPSTREAM_ERROR).",
  Unavailable: "The assistant is paused or temporarily unavailable (LLM_PAUSED, LLM_UNAVAILABLE).",
};

function components() {
  const responses = Object.fromEntries(Object.entries(errorResponses).map(([name, description]) => [name, {
    description,
    headers: { ...requestIdHeader, ...(name === "Unauthorized" && { "WWW-Authenticate": { schema: { type: "string", const: "Bearer" } } }) },
    content: jsonBody(ref("Error")),
  }]));
  const text = (maxLength: number, extra: object = {}) => ({ type: "string", minLength: 1, maxLength, ...extra });
  return {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer", description: "Access token (bp_…) from a one-time invitation." },
    },
    parameters: {
      IdempotencyKey: {
        name: "Idempotency-Key",
        in: "header",
        required: false,
        description: "Repeating the same key with the same token returns the original request instead of creating a new one.",
        schema: { type: "string", pattern: "^[\\x21-\\x7e]{1,64}$" },
      },
    },
    responses,
    schemas: {
      Error: {
        type: "object",
        required: ["error"],
        properties: {
          error: {
            type: "object",
            required: ["code", "message"],
            properties: { code: { type: "string", enum: errorCodes }, message: { type: "string" } },
          },
        },
      },
      Turn: {
        type: "object",
        required: ["role", "content"],
        properties: { role: { type: "string", enum: ["user", "assistant"] }, content: text(3000) },
      },
      AskRequest: {
        type: "object",
        required: ["question"],
        properties: {
          question: text(1500),
          history: {
            type: "array",
            maxItems: 12,
            description: "Earlier turns, alternating user and assistant, starting with user. At most 6 exchanges and 6000 characters in total.",
            items: ref("Turn"),
          },
          lang: { type: "string", enum: ["pl", "en"], description: "Detected from the question when omitted." },
        },
      },
      AgentAnswer: {
        type: "object",
        required: ["answer", "sources", "confidence", "status", "suggest_meeting"],
        properties: {
          answer: { type: "string" },
          sources: { type: "array", items: { type: "string" }, description: "IDs of the approved facts that support the answer." },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          status: { type: "string", enum: ["answered", "unknown", "refused"] },
          suggest_meeting: { type: "boolean" },
        },
      },
      Profile: {
        type: "object",
        required: ["facts"],
        properties: {
          facts: {
            type: "array",
            items: {
              type: "object",
              required: ["id", "category", "text"],
              properties: { id: { type: "string" }, category: { type: "string" }, text: { type: "string" } },
            },
          },
        },
      },
      Usage: {
        type: "object",
        required: ["remaining", "limit"],
        properties: { remaining: { type: "integer", minimum: 0 }, limit: { type: "integer", minimum: 1 } },
      },
      Slot: {
        type: "object",
        required: ["start", "end"],
        properties: { start: { type: "string", format: "date-time" }, end: { type: "string", format: "date-time" } },
      },
      MeetingSlots: {
        type: "object",
        required: ["verified", "timeZone", "slots"],
        properties: {
          verified: { type: "boolean", description: "False when availability could not be checked; Bartosz confirms provisional slots." },
          timeZone: { type: "string", const: "Europe/Warsaw" },
          slots: { type: "array", maxItems: 8, items: ref("Slot") },
        },
      },
      MeetingRequest: {
        type: "object",
        required: ["name", "email", "company", "slotStart"],
        properties: {
          name: text(80),
          email: { type: "string", format: "email", maxLength: 254 },
          company: text(120),
          slotStart: { type: "string", format: "date-time", description: "The start of a slot returned by /api/v1/meeting/slots." },
          note: { type: "string", maxLength: 500 },
        },
      },
      MeetingReceipt: {
        type: "object",
        required: ["id", "status", "slotStart", "createdAt"],
        properties: {
          id: { type: "string" },
          status: { type: "string", enum: ["pending", "confirmed", "rejected"] },
          slotStart: { type: "string", format: "date-time" },
          createdAt: { type: "string", format: "date-time" },
        },
      },
    },
  };
}

const commonErrors = { "401": response("Unauthorized"), "500": response("InternalError") };

export function openApiDocument() {
  return {
    openapi: "3.1.0",
    info: {
      title: "Bartosz Paszkowski — recruiting agent API",
      version: "1.0.0",
      description: "Answers recruitment questions about Bartosz Paszkowski from an approved fact base " +
        "and lets recruiters request a call. Every response carries an X-Request-Id header. " +
        "Cross-origin browser access is not enabled.",
    },
    servers: [{ url: new URL(config().PUBLIC_BASE_URL).origin }],
    security: [{ bearerAuth: [] }],
    paths: {
      "/api/v1/ask": {
        post: {
          operationId: "ask",
          summary: "Ask a question about Bartosz",
          description: "Counts toward the per-minute and daily request limits and the daily budget.",
          requestBody: { required: true, content: jsonBody(ref("AskRequest")) },
          responses: {
            "200": { description: "The answer with its sources.", headers: requestIdHeader, content: jsonBody(ref("AgentAnswer")) },
            "400": response("BadRequest"),
            "402": response("BudgetExceeded"),
            "429": response("TooManyRequests"),
            "502": response("UpstreamError"),
            "503": response("Unavailable"),
            ...commonErrors,
          },
        },
      },
      "/api/v1/profile": {
        get: {
          operationId: "getProfile",
          summary: "Concise profile built from approved facts",
          parameters: [{ name: "lang", in: "query", schema: { type: "string", enum: ["pl", "en"], default: "pl" } }],
          responses: {
            "200": { description: "Profile facts.", headers: requestIdHeader, content: jsonBody(ref("Profile")) },
            "400": response("BadRequest"),
            ...commonErrors,
          },
        },
      },
      "/api/v1/usage": {
        get: {
          operationId: "getUsage",
          summary: "Remaining requests for today (UTC)",
          responses: {
            "200": { description: "Daily usage.", headers: requestIdHeader, content: jsonBody(ref("Usage")) },
            ...commonErrors,
          },
        },
      },
      "/api/v1/meeting/slots": {
        get: {
          operationId: "listMeetingSlots",
          summary: "Free slots for a call with Bartosz",
          description: "Up to 8 slots of 30 minutes on the next working days, 10:00–17:00 Europe/Warsaw.",
          responses: {
            "200": { description: "Offered slots.", headers: requestIdHeader, content: jsonBody(ref("MeetingSlots")) },
            ...commonErrors,
          },
        },
      },
      "/api/v1/meeting/request": {
        post: {
          operationId: "requestMeeting",
          summary: "Request a call with Bartosz",
          description: "Does not call the model. Bartosz confirms by e-mail. Each token may have one pending " +
            "and three requests in total.",
          parameters: [{ $ref: "#/components/parameters/IdempotencyKey" }],
          requestBody: { required: true, content: jsonBody(ref("MeetingRequest")) },
          responses: {
            "200": { description: "A request with this Idempotency-Key already existed.", headers: requestIdHeader, content: jsonBody(ref("MeetingReceipt")) },
            "201": { description: "The request was created.", headers: requestIdHeader, content: jsonBody(ref("MeetingReceipt")) },
            "400": response("BadRequest"),
            "429": response("TooManyRequests"),
            ...commonErrors,
          },
        },
      },
    },
    components: components(),
  };
}
