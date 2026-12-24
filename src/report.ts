// 管什麼：建置不可竄改的驗證報告紀錄（report.json）並產出阿波羅風格離線簽核 HTML（report.html）。
// 誰呼叫：src/cli.ts（safe-build report 指令）與 tests/report.test.mjs。
// HTML 視覺版面修改位置：src/report-html.ts。

import { createHash } from "node:crypto";
import { lstat, mkdtemp, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { renderApolloReportHtml } from "./report-html.js";
import type { VerifyExecution } from "./verify.js";

export interface ReportRecord {
  kind: "safe-build-report";
  version: "0.1";
  semantics: {
    primaryVerdictRef: "results.verify";
    validationVerdictRef: "results.validate";
  };
  results: {
    validate: VerifyExecution["validationResult"];
    verify: VerifyExecution["verifyResult"];
  };
  trace: VerifyExecution["trace"];
}

export function buildReportRecord(execution: VerifyExecution): ReportRecord {
  return {
    kind: "safe-build-report",
    version: "0.1",
    semantics: {
      primaryVerdictRef: "results.verify",
      validationVerdictRef: "results.validate",
    },
    results: {
      validate: execution.validationResult,
      verify: execution.verifyResult,
    },
    trace: execution.trace,
  };
}

export function serializeReportRecord(report: ReportRecord): string {
  return JSON.stringify(report) + "\n";
}

export function renderReportHtml(
  report: ReportRecord,
  reportJson = serializeReportRecord(report),
): string {
  const hash = createHash("sha256")
    .update(Buffer.from(reportJson, "utf8"))
    .digest("hex");
  return renderApolloReportHtml(report, reportJson, hash);
}

export function renderReportBundle(execution: VerifyExecution): {
  reportJson: string;
  reportHtml: string;
} {
  const report = buildReportRecord(execution);
  const reportJson = serializeReportRecord(report);
  return { reportJson, reportHtml: renderReportHtml(report, reportJson) };
}

export async function publishReportBundle(
  outputDirectory: string,
  artifacts: { reportJson: string; reportHtml: string },
): Promise<void> {
  const parent = dirname(outputDirectory);
  try {
    await lstat(outputDirectory);
    throw new Error("REPORT_OUTPUT_EXISTS");
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const staging = await mkdtemp(
    join(parent, `.${basename(outputDirectory)}.stage-`),
  );
  await writeFile(join(staging, "report.json"), artifacts.reportJson, {
    encoding: "utf8",
    flag: "wx",
  });
  await writeFile(join(staging, "report.html"), artifacts.reportHtml, {
    encoding: "utf8",
    flag: "wx",
  });
  await rename(staging, outputDirectory);
}
