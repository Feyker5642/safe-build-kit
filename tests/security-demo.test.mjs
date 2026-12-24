// 管什麼：驗證 scripts/run-security-demo.mjs 三大資安情境（PASS / .env FAIL / SHA-256 竄改 FAIL）與離線 UI 零外部資源契約。
// 誰呼叫：npm test（node --test）。
// 涵蓋重點：三個情境真實回傳 exit 0 / 1 / 1、報表內容正確、ui/index.html 零外部 CDN。

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(testDirectory, "..");
const demoScriptPath = resolve(projectRoot, "scripts", "run-security-demo.mjs");
const uiHtmlPath = resolve(projectRoot, "ui", "index.html");

function runNodeScript(scriptPath, args = []) {
  return new Promise((resolveResult) => {
    execFile(
      process.execPath,
      [scriptPath, ...args],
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

test("security demo runs all 3 real Git scenarios with exact exit codes 0 / 1 / 1", async () => {
  const parent = await mkdtemp(join(tmpdir(), "safe-build-sec-demo-test-"));
  const result = await runNodeScript(demoScriptPath, [parent]);

  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stderr, "");

  const summary = JSON.parse(result.stdout);
  assert.equal(summary.kind, "safe-build-security-demo");
  assert.equal(summary.scenarios.length, 3);

  const [compliant, forbiddenEnv, tamperedEvidence] = summary.scenarios;

  assert.equal(compliant.id, "01-compliant-pass");
  assert.equal(compliant.status, "PASS");
  assert.equal(compliant.actualExitCode, 0);
  assert.equal(compliant.issueCount, 0);

  assert.equal(forbiddenEnv.id, "02-forbidden-env-fail");
  assert.equal(forbiddenEnv.status, "FAIL");
  assert.equal(forbiddenEnv.actualExitCode, 1);
  assert.ok(
    forbiddenEnv.issues.some(
      (issue) =>
        issue.reason === "FORBIDDEN_PATH_CHANGED" && issue.path === '".env"',
    ),
  );

  assert.equal(tamperedEvidence.id, "03-tampered-evidence-fail");
  assert.equal(tamperedEvidence.status, "FAIL");
  assert.equal(tamperedEvidence.actualExitCode, 1);
  assert.ok(
    tamperedEvidence.issues.some(
      (issue) => issue.reason === "ARTIFACT_HASH_MISMATCH",
    ),
  );

  for (const scenario of summary.scenarios) {
    assert.equal((await stat(scenario.reportJson)).isFile(), true);
    assert.equal((await stat(scenario.reportHtml)).isFile(), true);
    const html = await readFile(scenario.reportHtml, "utf8");
    assert.doesNotMatch(html, /<script\b/i);
    assert.doesNotMatch(html, /https?:\/\/|<link\b|<img\b/i);
    assert.match(html, new RegExp(scenario.status));
  }

  const envFailHtml = await readFile(forbiddenEnv.reportHtml, "utf8");
  assert.match(envFailHtml, /攔截 1 筆白名單外路徑/);
  assert.match(envFailHtml, /觸碰禁區：\.env/);
  assert.doesNotMatch(envFailHtml, /Git 無法讀取異動範圍/);

  const tamperFailHtml = await readFile(tamperedEvidence.reportHtml, "utf8");
  assert.match(tamperFailHtml, /MISMATCH/);
  assert.match(tamperFailHtml, /hash-mismatch/);
});

test("ui/index.html is standalone offline with zero external CDN or network asset links", async () => {
  const html = await readFile(uiHtmlPath, "utf8");
  assert.match(html, /KR-01/);
  assert.match(html, /01-compliant-pass/);
  assert.match(html, /02-forbidden-env-fail/);
  assert.match(html, /03-tampered-evidence-fail/);
  assert.doesNotMatch(
    html,
    /<link\b[^>]+href=["']https?:\/\/|<script\b[^>]+src=["']https?:\/\/|url\(["']?https?:\/\//i,
  );
  assert.doesNotMatch(html, /fonts\.googleapis\.com|cdn\.jsdelivr|unpkg\.com|cdnjs/i);
});
