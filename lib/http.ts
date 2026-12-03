import { randomUUID } from "node:crypto";
import { ApiError, mapError } from "./errors";
import { logRequest, requestIpHash, securityEvent } from "./log";

// Accept a fully JSON-escaped question and history, but bound memory before schema validation.
const maxBodyBytes = 64 * 1024;

export async function body(request: Request): Promise<unknown> {
  if (Number(request.headers.get("content-length")) > maxBodyBytes) {
    throw new ApiError("INPUT_TOO_LONG");
  }
  if (!request.body) {
    throw new ApiError("INVALID_REQUEST");
  }

  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let json = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      bytes += value.byteLength;
      if (bytes > maxBodyBytes) {
        await reader.cancel();
        throw new ApiError("INPUT_TOO_LONG");
      }
      json += decoder.decode(value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } catch (cause) {
    if (cause instanceof ApiError) {
      throw cause;
    }
    throw new ApiError("INVALID_REQUEST");
  } finally {
    reader.releaseLock();
  }
}

export function auditError(error: ApiError, ipHash: string, channel: string) {
  if ([401, 403, 429].includes(error.status)) {
    securityEvent(error.code, ipHash, error.tokenId, channel);
  }
}

interface RouteOptions {
  // Sent with every 401 so clients know which credential scheme to use.
  challenge?: string;
}

// Handlers without dynamic segments can be called with the request alone (e.g. in tests).
type ContextArgs<Context> = undefined extends Context ? [context?: Context] : [context: Context];

export function route<Context = unknown>(
  channel: string,
  handler: (request: Request, context: Context) => Response | Promise<Response>,
  options: RouteOptions = {},
) {
  return async (request: Request, ...[context]: ContextArgs<Context>) => {
    const forwardedId = request.headers.get("x-request-id");
    const requestId = forwardedId?.match(/^[0-9a-f-]{36}$/i)?.[0] ?? randomUUID();
    const start = Date.now();
    let event = "request";
    let upstreamStatus: number | undefined;
    let response: Response;
    try {
      response = await handler(request, context as Context);
    } catch (cause) {
      let error = mapError(cause);
      if (error.cause && typeof error.cause === "object" && "status" in error.cause) {
        if (typeof error.cause.status === "number") {
          upstreamStatus = error.cause.status;
        }
      }
      try {
        auditError(error, requestIpHash(request), channel);
      } catch (auditFailure) {
        error = new ApiError("INTERNAL", { cause: auditFailure });
      }
      event = error.code;
      response = Response.json({ error: { code: error.code, message: error.message } }, { status: error.status });
    }
    if (response.status === 401 && options.challenge) {
      response.headers.set("WWW-Authenticate", options.challenge);
    }
    response.headers.set("X-Request-Id", requestId);
    response.headers.set("Cache-Control", "no-store");
    logRequest({ requestId, channel, durationMs: Date.now() - start, status: response.status, event, upstreamStatus });
    return response;
  };
}

export function bearerRoute<Context = unknown>(
  channel: string,
  handler: (request: Request, context: Context) => Response | Promise<Response>,
) {
  return route(channel, handler, { challenge: "Bearer" });
}
