import { ZodError } from "zod";

const errors = {
  INVALID_REQUEST: [400, "Invalid request."],
  INPUT_TOO_LONG: [400, "Input exceeds the allowed length."],
  INVALID_SLOT: [400, "The selected slot is not available."],
  UNAUTHORIZED: [401, "Valid credentials required."],
  FORBIDDEN: [403, "Invalid request origin."],
  NOT_FOUND: [404, "Resource not found."],
  METHOD_NOT_ALLOWED: [405, "Method not allowed."],
  CONFLICT: [409, "The request was already decided."],
  RATE_LIMITED: [429, "Request limit reached."],
  MEETING_LIMIT: [429, "Meeting request limit reached."],
  BUDGET_EXCEEDED: [402, "Daily budget reached."],
  LLM_PAUSED: [503, "The assistant is paused."],
  LLM_UNAVAILABLE: [503, "The assistant is temporarily unavailable."],
  UPSTREAM_ERROR: [502, "The model service could not complete the request."],
  INTERNAL: [500, "Internal server error."],
} as const;

export type ErrorCode = keyof typeof errors;
export const errorCodes = Object.keys(errors) as ErrorCode[];

export class ApiError extends Error {
  readonly tokenId?: string;

  constructor(readonly code: ErrorCode, options?: ErrorOptions & { tokenId?: string }) {
    super(errors[code][1], options);
    this.tokenId = options?.tokenId;
  }

  get status() {
    return errors[this.code][0];
  }
}

export function mapError(cause: unknown) {
  if (cause instanceof ApiError) {
    return cause;
  }
  if (cause instanceof ZodError) {
    const tooLong = cause.issues.some(issue =>
      issue.code === "too_big" && (issue.origin === "string" || issue.origin === "array"),
    );
    return new ApiError(tooLong ? "INPUT_TOO_LONG" : "INVALID_REQUEST");
  }
  return new ApiError("INTERNAL", { cause });
}
