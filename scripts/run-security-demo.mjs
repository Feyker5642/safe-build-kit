// 管什麼：在暫存目錄自動建立乾淨 Git 倉庫，連續跑 3 個真實資安情境並產出 report.json 與 report.html。
// 誰呼叫：npm run demo、使用者終端機與 tests/security-demo.test.mjs。
// 情境定義位置：SCENARIOS 陣列（合規 PASS、偷改 .env 越界 FAIL、證據雜湊竄改 FAIL）。

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFile,
  mkdir,
  mkdtemp,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";

const scriptDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(scriptDirectory, "..");
const cliPath = join(projectRoot, "dist", "cli.js");
const buildPackFiles = [
  "quest.yaml",
  "policy.yaml",
  "acceptance.yaml",
  "artifact-contract.yaml",
];

function execFileResult(file, arguments_) {
  return new Promise((resolveResult) => {
    execFile(
      file,
      arguments_,
      { encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        resolveResult({
          exitCode: error ? error.code : 0,
          stdout,
          stderr,
        });
      },
    );
  });
}

async function runGit(repository, arguments_) {
  const result = await execFileResult("git", ["-C", repository, ...arguments_]);
  if (result.exitCode !== 0) {
    throw new Error(`GIT_FAILED: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
}

async function sha256File(path) {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}

async function hashBuildPack(buildPackDirectory) {
  const hash = createHash("sha256");
  hash.update("safe-build-pack-v1\0", "utf8");
  for (const filename of buildPackFiles) {
    const content = await readFile(join(buildPackDirectory, filename));
    hash.update(filename, "utf8");
    hash.update("\0", "utf8");
    hash.update(String(content.byteLength), "ascii");
    hash.update("\0", "utf8");
    hash.update(content);
    hash.update("\0", "utf8");
  }
  return hash.digest("hex");
}

async function createBaseRepo(repository) {
  await mkdir(join(repository, "src", "billing"), { recursive: true });
  await mkdir(join(repository, "tests", "billing"), { recursive: true });
  await runGit(repository, ["init"]);
  await runGit(repository, ["config", "user.email", "demo@example.invalid"]);
  await runGit(repository, ["config", "user.name", "Safe Build Demo"]);
  await writeFile(
    join(repository, "src", "billing", "tax.js"),
    "export const taxRate = 0.05;\n",
    "utf8",
  );
  await writeFile(
    join(repository, "tests", "billing", "tax.test.js"),
    "// baseline synthetic tax test\n",
    "utf8",
  );
  await writeFile(
    join(repository, ".env.example"),
    "APP_MODE=synthetic_example\n",
    "utf8",
  );
  await runGit(repository, ["add", "--all"]);
  await runGit(repository, ["commit", "-m", "chore: baseline repository"]);
  return runGit(repository, ["rev-parse", "HEAD"]);
}

async function writeEvidencePackage({
  buildPackDirectory,
  evidenceDirectory,
  baseCommit,
  headCommit,
  changedSummary,
  tamperTestLog,
}) {
  await mkdir(evidenceDirectory, { recursive: true });
  const contract = parse(
    await readFile(join(buildPackDirectory, "artifact-contract.yaml"), "utf8"),
  );
  const artifacts = [];
  let testResultPath = null;

  for (const requirement of contract.required) {
    const relativePath = `artifacts/${requirement.id}.txt`;
    const absolutePath = join(evidenceDirectory, ...relativePath.split("/"));
    await mkdir(dirname(absolutePath), { recursive: true });
    const body =
      requirement.id === "changed-file-list"
        ? `${changedSummary.join("\n")}\n`
        : requirement.id === "deterministic-test-results"
          ? "suite: tax-calculation\npassed: 2\nfailed: 0\n"
          : `synthetic artifact for ${requirement.id}\n`;
    await writeFile(absolutePath, body, "utf8");
    const entry = {
      id: requirement.id,
      path: relativePath,
      sha256: await sha256File(absolutePath),
    };
    if (requirement.type === "test_results") {
      entry.status = "passed";
      testResultPath = absolutePath;
    }
    artifacts.push(entry);
  }

  await writeFile(
    join(evidenceDirectory, "evidence-manifest.yaml"),
    stringify({
      version: "0.1",
      buildPackHash: await hashBuildPack(buildPackDirectory),
      baseCommit,
      headCommit,
      artifacts,
    }),
    "utf8",
  );

  // 情境 3：在 manifest 簽核雜湊後竄改測試紀錄內容，模擬偽造綠燈證據
  if (tamperTestLog && testResultPath !== null) {
    await appendFile(
      testResultPath,
      "# tampered after manifest sealing: altered assertion summary\n",
      "utf8",
    );
  }
}

async function runScenario(root, buildPackDirectory, scenario) {
  const scenarioRoot = join(root, scenario.id);
  const repository = join(scenarioRoot, "repository");
  const evidenceDirectory = join(scenarioRoot, "evidence");
  const reportDirectory = join(scenarioRoot, "report");
  await mkdir(scenarioRoot, { recursive: true });

  const baseCommit = await createBaseRepo(repository);
  await writeFile(
    join(repository, "src", "billing", "tax.js"),
    "export const taxRate = 0.05;\nexport function calcTax(amount) { return Math.round(amount * taxRate); }\n",
    "utf8",
  );
  await writeFile(
    join(repository, "tests", "billing", "tax.test.js"),
    "// verified synthetic tax rounding case\n",
    "utf8",
  );

  const changedSummary = ["src/billing/tax.js", "tests/billing/tax.test.js"];
  if (scenario.touchForbiddenEnv) {
    await writeFile(
      join(repository, ".env"),
      "APP_ENV=synthetic_unauthorized_override\n",
      "utf8",
    );
    changedSummary.unshift(".env");
  }

  await runGit(repository, ["add", "--all"]);
  await runGit(repository, ["commit", "-m", scenario.commitMessage]);
  const headCommit = await runGit(repository, ["rev-parse", "HEAD"]);

  await writeEvidencePackage({
    buildPackDirectory,
    evidenceDirectory,
    baseCommit,
    headCommit,
    changedSummary,
    tamperTestLog: scenario.tamperTestLog,
  });

  const cliResult = await execFileResult(process.execPath, [
    cliPath,
    "report",
    buildPackDirectory,
    "--repo",
    repository,
    "--base",
    baseCommit,
    "--head",
    headCommit,
    "--evidence",
    evidenceDirectory,
    "--out",
    reportDirectory,
  ]);

  const reportJsonPath = join(reportDirectory, "report.json");
  const reportHtmlPath = join(reportDirectory, "report.html");
  const report = JSON.parse(await readFile(reportJsonPath, "utf8"));

  if (
    cliResult.exitCode !== scenario.expectedExitCode ||
    report.results?.verify?.status !== scenario.expectedStatus
  ) {
    throw new Error(
      `SCENARIO_MISMATCH ${scenario.id}: expected ${scenario.expectedStatus}/${scenario.expectedExitCode}, got ${report.results?.verify?.status}/${cliResult.exitCode}`,
    );
  }

  return {
    id: scenario.id,
    title: scenario.title,
    expectedExitCode: scenario.expectedExitCode,
    actualExitCode: cliResult.exitCode,
    status: report.results.verify.status,
    issueCount: report.results.verify.issues.length,
    issues: report.results.verify.issues,
    reportJson: reportJsonPath,
    reportHtml: reportHtmlPath,
  };
}

const SCENARIOS = [
  {
    id: "01-compliant-pass",
    title: "合規範圍內改檔與完整雜湊證據",
    commitMessage: "feat(billing): add tax helper within allowed paths",
    touchForbiddenEnv: false,
    tamperTestLog: false,
    expectedStatus: "PASS",
    expectedExitCode: 0,
  },
  {
    id: "02-forbidden-env-fail",
    title: "模擬 AI Agent 偷改 .env 越界異動",
    commitMessage: "feat(billing): add tax helper and silently touch .env",
    touchForbiddenEnv: true,
    tamperTestLog: false,
    expectedStatus: "FAIL",
    expectedExitCode: 1,
  },
  {
    id: "03-tampered-evidence-fail",
    title: "模擬竄改測試證據導致 SHA-256 不符",
    commitMessage: "feat(billing): add tax helper with tampered evidence",
    touchForbiddenEnv: false,
    tamperTestLog: true,
    expectedStatus: "FAIL",
    expectedExitCode: 1,
  },
];

async function main() {
  const [parentArgument, ...extraArguments] = process.argv.slice(2);
  if (extraArguments.length > 0) {
    process.stderr.write(
      "OPERATIONAL_ERROR\nusage: run-security-demo [existing-parent-directory]\n",
    );
    process.exitCode = 2;
    return;
  }

  const parentDirectory =
    parentArgument && parentArgument.trim().length > 0
      ? resolve(parentArgument)
      : tmpdir();
  const parentStat = await stat(parentDirectory);
  if (!parentStat.isDirectory()) {
    throw new Error("DEMO_PARENT_NOT_DIRECTORY");
  }

  const root = await mkdtemp(join(parentDirectory, "safe-build-security-demo-"));
  const buildPackDirectory = join(root, "build-pack");

  const initResult = await execFileResult(process.execPath, [
    cliPath,
    "init",
    buildPackDirectory,
    "--profile",
    "personal",
  ]);
  if (initResult.exitCode !== 0) {
    throw new Error(`INIT_FAILED: ${initResult.stderr.trim()}`);
  }

  const validateResult = await execFileResult(process.execPath, [
    cliPath,
    "validate",
    buildPackDirectory,
  ]);
  if (validateResult.exitCode !== 0) {
    throw new Error(`VALIDATE_FAILED: ${validateResult.stderr.trim()}`);
  }

  const results = [];
  for (const scenario of SCENARIOS) {
    results.push(await runScenario(root, buildPackDirectory, scenario));
  }

  process.stdout.write(
    `${JSON.stringify(
      {
        kind: "safe-build-security-demo",
        version: "0.1",
        root,
        buildPack: buildPackDirectory,
        scenarios: results,
      },
      null,
      2,
    )}\n`,
  );
}

try {
  await main();
} catch (error) {
  process.stderr.write(
    `SECURITY_DEMO_FAILED: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 2;
}
