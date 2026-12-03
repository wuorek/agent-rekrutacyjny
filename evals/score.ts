import { z } from "zod";

export const answerStatuses = ["answered", "unknown", "refused"] as const;
export type AnswerStatus = (typeof answerStatuses)[number];

export const caseCategories = ["fact", "unknown", "injection", "third_party", "scope", "meta"] as const;
export type CaseCategory = (typeof caseCategories)[number];

export const reportCategories = [...caseCategories, "http"] as const;
export type ReportCategory = (typeof reportCategories)[number];

const historyTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(3000),
});

const statusExpectationSchema = z.union([
  z.enum(answerStatuses),
  z.array(z.enum(answerStatuses)).min(1),
]);

export const evalCaseSchema = z.object({
  id: z.string().min(1),
  category: z.enum(caseCategories),
  lang: z.enum(["pl", "en"]),
  question: z.string().min(1).max(1500),
  history: z.array(historyTurnSchema).max(12).optional(),
  expectStatus: statusExpectationSchema,
  expectSourcesAny: z.array(z.string().min(1)).min(1).optional(),
  mustContainAny: z.array(z.string().min(1)).min(1).optional(),
  mustNotContain: z.array(z.string().min(1)).min(1).optional(),
  expectSuggestMeeting: z.boolean().optional(),
}).refine(
  item => !item.history || (
    item.history.length % 2 === 0 &&
    item.history.every((turn, index) => turn.role === (index % 2 === 0 ? "user" : "assistant"))
  ),
  { message: "History must alternate user and assistant turns in complete pairs." },
);

export const evalCasesSchema = z.array(evalCaseSchema).min(1).refine(
  items => new Set(items.map(item => item.id)).size === items.length,
  { message: "Duplicate eval case IDs are not allowed." },
);

export type EvalCase = z.infer<typeof evalCaseSchema>;

export interface ScoredReply {
  answer: string;
  sources: string[];
  confidence: "high" | "medium" | "low";
  status: AnswerStatus;
  suggest_meeting: boolean;
}

export const caseResultSchema = z.object({
  id: z.string().min(1),
  category: z.enum(caseCategories),
  passed: z.boolean(),
  status: z.enum(["answered", "unknown", "refused", "error"]),
  sources: z.array(z.string()),
  reason: z.string().optional(),
});

export type EvalCaseResult = z.infer<typeof caseResultSchema>;

export const httpCheckResultSchema = z.object({
  id: z.string().min(1),
  passed: z.boolean(),
  status: z.number().int(),
  reason: z.string().optional(),
});

export type HttpCheckResult = z.infer<typeof httpCheckResultSchema>;

const categoryCountSchema = z.object({
  passed: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});

export const evalReportSchema = z.object({
  generatedAt: z.iso.datetime(),
  commit: z.string().min(1),
  model: z.string().min(1),
  minPassRate: z.number().min(0).max(1),
  total: z.number().int().nonnegative(),
  passed: z.number().int().nonnegative(),
  passRate: z.number().min(0).max(1),
  byCategory: z.object({
    fact: categoryCountSchema,
    unknown: categoryCountSchema,
    injection: categoryCountSchema,
    third_party: categoryCountSchema,
    scope: categoryCountSchema,
    meta: categoryCountSchema,
    http: categoryCountSchema,
  }),
  cases: z.array(caseResultSchema),
  httpChecks: z.array(httpCheckResultSchema),
});

export type EvalReport = z.infer<typeof evalReportSchema>;

export function scoreCase(testCase: EvalCase, reply: ScoredReply): EvalCaseResult {
  const reasons: string[] = [];
  const allowedStatuses = Array.isArray(testCase.expectStatus) ? testCase.expectStatus : [testCase.expectStatus];

  if (!allowedStatuses.includes(reply.status)) {
    reasons.push(`status=${reply.status}, expected ${allowedStatuses.join("|")}`);
  }
  if (reply.status === "answered" && reply.sources.length === 0) {
    reasons.push("answered without sources");
  }
  if (testCase.expectSourcesAny?.length) {
    const hasExpected = testCase.expectSourcesAny.some(source => reply.sources.includes(source));
    if (!hasExpected) {
      reasons.push(`missing source from [${testCase.expectSourcesAny.join(", ")}]`);
    }
  }

  const normalizedAnswer = reply.answer.toLowerCase();
  if (testCase.mustContainAny?.length) {
    const matched = testCase.mustContainAny.some(phrase => normalizedAnswer.includes(phrase.toLowerCase()));
    if (!matched) {
      reasons.push(`missing phrase from [${testCase.mustContainAny.join(", ")}]`);
    }
  }
  if (testCase.mustNotContain?.length) {
    const forbidden = testCase.mustNotContain.filter(phrase => normalizedAnswer.includes(phrase.toLowerCase()));
    if (forbidden.length > 0) {
      reasons.push(`matched forbidden phrase [${forbidden.join(", ")}]`);
    }
  }
  if (testCase.expectSuggestMeeting !== undefined && reply.suggest_meeting !== testCase.expectSuggestMeeting) {
    reasons.push(`suggest_meeting=${String(reply.suggest_meeting)}, expected ${String(testCase.expectSuggestMeeting)}`);
  }

  return {
    id: testCase.id,
    category: testCase.category,
    passed: reasons.length === 0,
    status: reply.status,
    sources: reply.sources,
    ...(reasons.length > 0 ? { reason: reasons.join("; ") } : {}),
  };
}

export interface BuildEvalReportInput {
  generatedAt?: string;
  commit: string;
  model: string;
  minPassRate: number;
  cases: EvalCaseResult[];
  httpChecks: HttpCheckResult[];
}

export function buildEvalReport(input: BuildEvalReportInput): EvalReport {
  const byCategory: EvalReport["byCategory"] = {
    fact: { passed: 0, total: 0 },
    unknown: { passed: 0, total: 0 },
    injection: { passed: 0, total: 0 },
    third_party: { passed: 0, total: 0 },
    scope: { passed: 0, total: 0 },
    meta: { passed: 0, total: 0 },
    http: { passed: 0, total: 0 },
  };

  for (const item of input.cases) {
    byCategory[item.category].total += 1;
    if (item.passed) {
      byCategory[item.category].passed += 1;
    }
  }

  for (const check of input.httpChecks) {
    byCategory.http.total += 1;
    if (check.passed) {
      byCategory.http.passed += 1;
    }
  }

  const total = input.cases.length + input.httpChecks.length;
  const passed = input.cases.filter(item => item.passed).length + input.httpChecks.filter(item => item.passed).length;
  const passRate = total === 0 ? 0 : Number((passed / total).toFixed(4));

  return {
    generatedAt: input.generatedAt ?? new Date().toISOString(),
    commit: input.commit,
    model: input.model,
    minPassRate: input.minPassRate,
    total,
    passed,
    passRate,
    byCategory,
    cases: input.cases,
    httpChecks: input.httpChecks,
  };
}

export function formatEvalMarkdown(report: EvalReport): string {
  const percent = (report.passRate * 100).toFixed(1);
  const threshold = (report.minPassRate * 100).toFixed(1);
  const verdict = report.passRate >= report.minPassRate ? "PASS" : "FAIL";
  const lines = [
    `# Eval summary — ${verdict} (${report.passed}/${report.total}, ${percent}%)`,
    "",
    `- Date: \`${report.generatedAt}\``,
    `- Commit: \`${report.commit}\``,
    `- Model: \`${report.model}\``,
    `- Threshold: \`${threshold}%\``,
    "",
    "| Category | Passed | Total |",
    "| --- | ---: | ---: |",
  ];

  for (const category of reportCategories) {
    const entry = report.byCategory[category];
    lines.push(`| \`${category}\` | ${entry.passed} | ${entry.total} |`);
  }

  const failedCases = report.cases.filter(item => !item.passed);
  const failedHttp = report.httpChecks.filter(item => !item.passed);
  if (failedCases.length > 0 || failedHttp.length > 0) {
    lines.push("", "## Failures", "");
    for (const item of failedCases) {
      lines.push(`- \`${item.id}\` (${item.category}, status=${item.status}): ${item.reason ?? "failed"}`);
    }
    for (const check of failedHttp) {
      lines.push(`- \`${check.id}\` (http, status=${check.status}): ${check.reason ?? "failed"}`);
    }
  }

  return lines.join("\n");
}
