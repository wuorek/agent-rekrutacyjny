import { z } from "zod";

const required = z.string().trim().min(1);
const price = z.coerce.number().positive();
const environment = z.object({
  ANTHROPIC_API_KEY: required,
  ANTHROPIC_MODEL: required,
  SESSION_SECRET: z.string().min(32),
  ADMIN_PASSWORD_HASH: z.string().regex(/^[a-f0-9]{32}:[a-f0-9]{128}$/),
  PUBLIC_BASE_URL: z.url({ protocol: /^https?$/ }),
  DB_PATH: required,
  DAILY_BUDGET_USD: price.default(2),
  MODEL_INPUT_USD_PER_MILLION: price,
  MODEL_OUTPUT_USD_PER_MILLION: price,
  MODEL_CACHE_READ_USD_PER_MILLION: price,
  MODEL_CACHE_WRITE_USD_PER_MILLION: price,
  RESEND_API_KEY: required.optional(),
  NOTIFY_EMAIL: z.email().optional(),
  MAIL_FROM: required.optional(),
  MEETING_LINK: z.url().optional(),
  GOOGLE_SA_JSON_B64: required.optional(),
  GOOGLE_CALENDAR_ID: required.optional(),
});

let cached: z.infer<typeof environment> | undefined;

export function config() {
  if (cached) {
    return cached;
  }
  const values = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value !== ""));
  const result = environment.safeParse(values);
  if (!result.success) {
    const keys = result.error.issues.map(issue => issue.path.join("."));
    throw new Error(`Invalid environment variables: ${keys.join(", ")}`);
  }
  cached = result.data;
  return cached;
}

export function resetConfigForTests() {
  cached = undefined;
}
