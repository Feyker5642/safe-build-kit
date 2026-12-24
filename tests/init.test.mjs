// 管什麼：驗證 safe-build init 指令（personal / controlled 範本生成、防覆蓋與即時通過 validate）。
// 誰呼叫：npm test（node --test）。
// 涵蓋重點：兩套 profile、防覆蓋既有檔案、非法參數退出碼 2。

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const testDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(testDirectory, "..");
const cliPath = resolve(projectRoot, "dist", "cli.js");

function runCli(args) {
  return new Promise((resolveResult) => {
    execFile(
      process.execPath,
      [cliPath, ...args],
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

for (const profile of ["personal", "controlled"]) {
  test(`init creates a schema-valid ${profile} Build Pack that passes validate`, async () => {
    const root = await mkdtemp(join(tmpdir(), `safe-build-init-${profile}-`));
    const target = join(root, ".safe-build");

    const initResult = await runCli(["init", target, "--profile", profile]);
    assert.equal(initResult.exitCode, 0, initResult.stderr);
    assert.match(initResult.stdout, /^PASS\r?\n/);
    assert.match(initResult.stdout, new RegExp(`profile: ${profile}`));
    assert.equal(initResult.stderr, "");

    const files = (await readdir(target)).sort();
    assert.deepEqual(files, [
      "acceptance.yaml",
      "artifact-contract.yaml",
      "policy.yaml",
      "quest.yaml",
    ]);

    const validateResult = await runCli(["validate", target]);
    assert.deepEqual(validateResult, {
      exitCode: 0,
      stdout: "PASS\n",
      stderr: "",
    });
  });
}

test("init defaults to personal profile when --profile is omitted", async () => {
  const root = await mkdtemp(join(tmpdir(), "safe-build-init-default-"));
  const target = join(root, "pack");

  const result = await runCli(["init", target]);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout, /profile: personal/);

  const quest = await readFile(join(target, "quest.yaml"), "utf8");
  assert.match(quest, /profile: personal/);
});

test("init fails closed and never overwrites an existing Build Pack", async () => {
  const root = await mkdtemp(join(tmpdir(), "safe-build-init-protect-"));
  const target = join(root, ".safe-build");

  const first = await runCli(["init", target, "--profile", "personal"]);
  assert.equal(first.exitCode, 0);

  const policyPath = join(target, "policy.yaml");
  const sentinel = `${await readFile(policyPath, "utf8")}# custom-sentinel\n`;
  await writeFile(policyPath, sentinel, "utf8");

  const second = await runCli(["init", target, "--profile", "controlled"]);
  assert.equal(second.exitCode, 2);
  assert.equal(second.stdout, "");
  assert.match(second.stderr, /^OPERATIONAL_ERROR\r?\n/);
  assert.match(second.stderr, /INIT_TARGET_EXISTS/);
  assert.equal(await readFile(policyPath, "utf8"), sentinel);
});

test("init rejects unknown profile with exit code 2", async () => {
  const root = await mkdtemp(join(tmpdir(), "safe-build-init-bad-profile-"));
  const target = join(root, ".safe-build");

  const result = await runCli(["init", target, "--profile", "enterprise"]);
  assert.equal(result.exitCode, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^OPERATIONAL_ERROR\r?\n/);
  assert.match(result.stderr, /usage: safe-build init/);
});
