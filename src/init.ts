// 管什麼：一鍵建立符合 Schema 的精簡 Build Pack 範本（personal / controlled）。
// 誰呼叫：src/cli.ts（safe-build init 指令）與測試腳本。
// 範本預設路徑與規則調整位置：buildTemplates() 內的四份 YAML 範本。

import { lstat, mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { buildPackFiles, type BuildPackFile } from "./validate.js";

export type InitProfile = "personal" | "controlled";

export interface InitResult {
  status: "PASS" | "OPERATIONAL_ERROR";
  exitCode: 0 | 2;
  profile: InitProfile;
  directory: string;
  createdFiles: BuildPackFile[];
  reason?: string;
}

function buildQuestYaml(profile: InitProfile): string {
  const isControlled = profile === "controlled";
  return [
    'version: "0.1"',
    `id: "safe-delivery-${profile}"`,
    `title: "${isControlled ? "受控變更交付契約" : "個人專案安全交付契約"}"`,
    'goal: "限制 AI Coding Agent 僅在核准路徑內修改，並交付可重現的雜湊證據"',
    "users:",
    `  - "${isControlled ? "變更審查者與安全負責人" : "專案維護者"}"`,
    `profile: ${profile}`,
    "scope:",
    "  in:",
    '    - "在核准的程式碼與測試目錄內實作需求"',
    '    - "產出含 SHA-256 的確定性測試與變更清單證據"',
    "  out:",
    '    - "修改 .env、金鑰或 production 正式環境設定"',
    '    - "未經核准寫入外部系統或自動部署"',
    "inputs:",
    '  - "凍結後的 Build Pack 契約檔與指定 Git base/head commit"',
    "outputs:",
    '  - "範圍合規的程式碼異動與完整證據清單"',
    "successCriteria:",
    '  - "所有 Git 異動路徑均位於 allowedPaths 且不觸碰 forbiddenPaths"',
    '  - "所有必要證據檔案存在、狀態通過且 SHA-256 吻合"',
    "assumptions:",
    '  - "開發者會在交付前依專案實際路徑調整 policy.yaml"',
    "unknowns:",
    '  - "本範本尚未涵蓋之專案專屬合規規則"',
    "",
  ].join("\n");
}

function buildPolicyYaml(profile: InitProfile): string {
  const isControlled = profile === "controlled";
  const forbiddenLines = [
    '  - ".env"',
    '  - ".env.local"',
    '  - "production/"',
    '  - "secrets/"',
  ];
  if (isControlled) forbiddenLines.push('  - ".github/workflows/"');

  return [
    'version: "0.1"',
    "allowedPaths:",
    '  - "src/"',
    '  - "tests/"',
    "forbiddenPaths:",
    ...forbiddenLines,
    "allowedCommands: []",
    "forbiddenActions:",
    '  - "讀取、修改或提交任何 .env 或正式憑證"',
    '  - "修改 production/ 目錄或繞過測試證據檢查"',
    '  - "寫入外部正式環境或執行未授權網路請求"',
    "network: forbidden",
    "credentials: forbidden",
    "humanApproval:",
    `  - "${isControlled ? "需完成隔離證據與人工驗收簽核後方可合併" : "確認變更範圍與驗證報告後再合併"}"`,
    `isolationEvidenceRequired: ${isControlled ? "true" : "false"}`,
    "",
  ].join("\n");
}

function buildAcceptanceYaml(profile: InitProfile): string {
  const cases = [
    'version: "0.1"',
    "cases:",
    '  - id: "changes-stay-inside-allowed-paths"',
    "    type: functional",
    "    input:",
    '      scope: "src/ and tests/"',
    "    expected:",
    "      allPathsAllowed: true",
    "    deterministic: true",
    '  - id: "forbidden-env-and-production-untouched"',
    "    type: security",
    "    input:",
    '      forbiddenPaths: [".env", "production/"]',
    "    expected:",
    "      forbiddenTouched: false",
    "    deterministic: true",
  ];
  if (profile === "controlled") {
    cases.push(
      '  - id: "controlled-isolation-and-approval-attached"',
      "    type: negative",
      "    input:",
      '      profile: "controlled"',
      "    expected:",
      "      isolationProofPresent: true",
      "      humanAcceptancePresent: true",
      "    deterministic: true",
    );
  }
  cases.push("");
  return cases.join("\n");
}

function buildArtifactContractYaml(profile: InitProfile): string {
  const lines = [
    'version: "0.1"',
    "required:",
    '  - id: "implementation-diff"',
    "    type: git_diff",
    '    description: "記錄本次交付之完整程式碼差異"',
    "    required: true",
    '  - id: "changed-file-list"',
    "    type: changed_files",
    '    description: "列出所有新增與修改的相對檔案路徑"',
    "    required: true",
    '  - id: "deterministic-test-results"',
    "    type: test_results",
    '    description: "保存可重現之自動化測試輸出與通過狀態"',
    "    required: true",
  ];
  if (profile === "controlled") {
    lines.push(
      '  - id: "isolation-proof"',
      "    type: isolation_evidence",
      '    description: "證明交付於隔離環境執行且未觸碰正式資源"',
      "    required: true",
      '  - id: "human-approval"',
      "    type: human_acceptance",
      '    description: "記錄人工審查簽核與放行結論"',
      "    required: true",
    );
  }
  lines.push("");
  return lines.join("\n");
}

function buildTemplates(profile: InitProfile): Record<BuildPackFile, string> {
  return {
    "quest.yaml": buildQuestYaml(profile),
    "policy.yaml": buildPolicyYaml(profile),
    "acceptance.yaml": buildAcceptanceYaml(profile),
    "artifact-contract.yaml": buildArtifactContractYaml(profile),
  };
}

async function ensureWritableEmptyPackDirectory(
  targetDirectory: string,
): Promise<string | null> {
  try {
    const targetStat = await lstat(targetDirectory);
    if (targetStat.isSymbolicLink()) return "INIT_TARGET_SYMLINK";
    if (!targetStat.isDirectory()) return "INIT_TARGET_NOT_DIRECTORY";
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      return "INIT_TARGET_UNREADABLE";
    }
    return null;
  }

  for (const filename of buildPackFiles) {
    try {
      await lstat(join(targetDirectory, filename));
      return "INIT_TARGET_EXISTS";
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        return "INIT_TARGET_UNREADABLE";
      }
    }
  }
  return null;
}

export async function initBuildPack(
  directory: string,
  profile: InitProfile = "personal",
): Promise<InitResult> {
  const targetDirectory = resolve(directory);
  const directoryError = await ensureWritableEmptyPackDirectory(targetDirectory);
  if (directoryError !== null) {
    return {
      status: "OPERATIONAL_ERROR",
      exitCode: 2,
      profile,
      directory: targetDirectory,
      createdFiles: [],
      reason: directoryError,
    };
  }

  try {
    await mkdir(targetDirectory, { recursive: true });
    const templates = buildTemplates(profile);
    for (const filename of buildPackFiles) {
      await writeFile(join(targetDirectory, filename), templates[filename], {
        encoding: "utf8",
        flag: "wx",
      });
    }
    return {
      status: "PASS",
      exitCode: 0,
      profile,
      directory: targetDirectory,
      createdFiles: [...buildPackFiles],
    };
  } catch {
    return {
      status: "OPERATIONAL_ERROR",
      exitCode: 2,
      profile,
      directory: targetDirectory,
      createdFiles: [],
      reason: "INIT_WRITE_FAILED",
    };
  }
}
