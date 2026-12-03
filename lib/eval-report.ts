import { existsSync, readFileSync } from "node:fs";
import { evalReportSchema, type EvalReport } from "@/evals/score";

export function readLatestEval(filePath = "data/eval/latest.json"): EvalReport | null {
  if (!existsSync(filePath)) {
    return null;
  }
  try {
    const raw: unknown = JSON.parse(readFileSync(filePath, "utf8"));
    const parsed = evalReportSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
