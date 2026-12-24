// 管什麼：將驗證結果渲染為阿波羅工程美學的純離線、零 JS、零外部資源簽核報告 HTML。
// 誰呼叫：src/report.ts（renderReportHtml）。
// 視覺色票與門禁狀態對應：頂部 CSS 變數與 buildGateSummaries()。

import type { ReportRecord } from "./report.js";
import type { ValidationIssue } from "./validate.js";
import type { EvidenceArtifactObservation } from "./verify.js";

type GateTone = "pass" | "fail" | "warn" | "neutral";

interface GateSummary {
  code: string;
  label: string;
  state: string;
  tone: GateTone;
  detail: string;
}

const REASON_LABELS: Record<string, string> = {
  FORBIDDEN_PATH_CHANGED: "觸碰明令禁止的高風險路徑（如 .env 或 production/）",
  PATH_OUTSIDE_ALLOWLIST: "異動路徑超出 policy.yaml 核准白名單範圍",
  ARTIFACT_HASH_MISMATCH: "證據檔案實測 SHA-256 與清單宣告不符（疑似遭竄改）",
  BUILD_PACK_HASH_MISMATCH: "證據對應的契約雜湊與本次凍結契約不符",
  BASE_COMMIT_MISMATCH: "證據記載的 baseCommit 與實際比對起點不符",
  HEAD_COMMIT_MISMATCH: "證據記載的 headCommit 與實際交付終點不符",
  ARTIFACT_STATUS_FAILED: "必要證據明確回報測試或檢查失敗",
  REQUIRED_ARTIFACT_ENTRY_MISSING: "缺少契約規定的必要交付證據項目",
  REQUIRED_ARTIFACT_STATUS_UNKNOWN: "必要證據狀態為 unknown，無法自動放行",
  CONTROLLED_ISOLATION_EVIDENCE_MISSING: "受控等級缺少必要隔離證據",
  CONTROLLED_HUMAN_ACCEPTANCE_MISSING: "受控等級缺少必要人工驗收簽核",
  EVIDENCE_FILE_MISSING: "清單宣告的證據檔案不存在",
  NOT_A_GIT_REPOSITORY: "指定路徑不是有效的 Git 倉庫",
  GIT_REF_NOT_COMMIT: "指定的 base 或 head 參照無法解析為有效 Commit",
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const map: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return map[character] ?? character;
  });
}

function statusTone(status: string): GateTone {
  if (status === "PASS") return "pass";
  if (status === "FAIL" || status === "VALIDATION_FAIL") return "fail";
  if (status === "BLOCKED" || status === "OPERATIONAL_ERROR") return "warn";
  return "neutral";
}

function explainReason(reason: string): string {
  const token = reason.split(" ")[0] ?? reason;
  return REASON_LABELS[token] ?? "請核對下方機器裁決代碼與原始 JSON 細節";
}

function stripQuotedPath(issuePath: string): string {
  if (issuePath.startsWith('"') && issuePath.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(issuePath);
      if (typeof parsed === "string") return parsed;
    } catch {
      return issuePath;
    }
  }
  return issuePath;
}

function buildGateSummaries(report: ReportRecord): GateSummary[] {
  const issues = report.results.verify.issues;
  const validateStatus = report.results.validate.status;
  const changedPaths = report.trace.repository.changedPaths;
  const artifacts = report.trace.evidence.artifacts;

  const allowlistHits = issues.filter(
    (entry) => entry.reason === "PATH_OUTSIDE_ALLOWLIST",
  );
  const forbiddenHits = issues.filter(
    (entry) => entry.reason === "FORBIDDEN_PATH_CHANGED",
  );
  const evidenceHits = issues.filter(
    (entry) =>
      entry.file === "evidence-manifest.yaml" ||
      entry.file === "artifact-contract.yaml" ||
      entry.reason.includes("HASH_MISMATCH") ||
      entry.reason.includes("ARTIFACT_"),
  );
  const gitError = issues.some(
    (entry) =>
      entry.file === "<git>" &&
      entry.reason !== "FORBIDDEN_PATH_CHANGED" &&
      entry.reason !== "PATH_OUTSIDE_ALLOWLIST",
  );

  return [
    {
      code: "01",
      label: "CONTRACT SCHEMA",
      state: validateStatus,
      tone: statusTone(validateStatus),
      detail:
        validateStatus === "PASS"
          ? "4 份契約與交叉規則完整"
          : `契約異常 ${report.results.validate.issues.length} 項`,
    },
    {
      code: "02",
      label: "PATH ALLOWLIST",
      state: gitError
        ? "ERROR"
        : allowlistHits.length > 0
          ? "FAIL"
          : changedPaths === null
            ? "N/A"
            : "PASS",
      tone: gitError
        ? "warn"
        : allowlistHits.length > 0
          ? "fail"
          : changedPaths === null
            ? "neutral"
            : "pass",
      detail: gitError
        ? "Git 無法讀取異動範圍"
        : allowlistHits.length > 0
          ? `攔截 ${allowlistHits.length} 筆白名單外路徑`
          : changedPaths === null
            ? "未執行 Git 差異比對"
            : `共 ${changedPaths.length} 檔均在核准範圍`,
    },
    {
      code: "03",
      label: "FORBIDDEN PATHS",
      state: gitError
        ? "ERROR"
        : forbiddenHits.length > 0
          ? "FAIL"
          : changedPaths === null
            ? "N/A"
            : "PASS",
      tone: gitError
        ? "warn"
        : forbiddenHits.length > 0
          ? "fail"
          : changedPaths === null
            ? "neutral"
            : "pass",
      detail: gitError
        ? "無法確認禁區是否異動"
        : forbiddenHits.length > 0
          ? `觸碰禁區：${forbiddenHits.map((i) => stripQuotedPath(i.path)).join(", ")}`
          : changedPaths === null
            ? "未執行禁區比對"
            : "零觸碰 .env 與禁止路徑",
    },
    {
      code: "04",
      label: "EVIDENCE SHA-256",
      state:
        evidenceHits.length > 0
          ? report.results.verify.status === "BLOCKED"
            ? "BLOCKED"
            : report.results.verify.status === "OPERATIONAL_ERROR"
              ? "ERROR"
              : "FAIL"
          : artifacts === null
            ? "N/A"
            : "PASS",
      tone:
        evidenceHits.length > 0
          ? report.results.verify.status === "FAIL"
            ? "fail"
            : "warn"
          : artifacts === null
            ? "neutral"
            : "pass",
      detail:
        evidenceHits.length > 0
          ? `證據異常 ${evidenceHits.length} 項`
          : artifacts === null
            ? "未載入證據清單"
            : `${artifacts.length} 份證據雜湊全數吻合`,
    },
  ];
}

function renderIssuesSection(issues: ValidationIssue[]): string {
  if (issues.length === 0) {
    return `<section class="section"><h2>驗收異常清單</h2><p class="ok-note">全部檢查通過：未發現越界改檔、契約違規或證據雜湊異常。</p></section>`;
  }
  const rows = issues
    .map(
      (entry) =>
        `<tr><td class="mono">${escapeHtml(entry.file)}</td><td class="mono path-cell">${escapeHtml(entry.path)}</td><td><span class="code-tag">${escapeHtml(entry.reason)}</span><div class="reason-zh">${escapeHtml(explainReason(entry.reason))}</div></td></tr>`,
    )
    .join("");
  return `<section class="section"><h2>驗收異常清單（${issues.length} 項）</h2><table><thead><tr><th>來源</th><th>位置</th><th>裁決代碼與說明</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

function renderChangedPathsSection(report: ReportRecord): string {
  const { repository, buildPack, evidence } = report.trace;
  const forbiddenSet = new Set(
    report.results.verify.issues
      .filter((i) => i.reason === "FORBIDDEN_PATH_CHANGED")
      .map((i) => stripQuotedPath(i.path)),
  );
  const outsideSet = new Set(
    report.results.verify.issues
      .filter((i) => i.reason === "PATH_OUTSIDE_ALLOWLIST")
      .map((i) => stripQuotedPath(i.path)),
  );

  const metaEntries: ReadonlyArray<[string, string]> = [
    ["Base Commit", repository.baseCommit ?? repository.requestedBaseRef],
    ["Head Commit", repository.headCommit ?? repository.requestedHeadRef],
    ["Build Pack SHA-256", buildPack.hash ?? "未計算"],
    ["Manifest SHA-256", evidence.manifestHash ?? "未讀取"],
  ];
  const metaRows = metaEntries
    .map(
      ([label, value]) =>
        `<tr><th>${escapeHtml(label)}</th><td class="mono break">${escapeHtml(value)}</td></tr>`,
    )
    .join("");

  const pathItems =
    repository.changedPaths === null
      ? `<p class="muted">本次未取得 Git 異動清單。</p>`
      : repository.changedPaths.length === 0
        ? `<p class="muted">Base 與 Head 之間無檔案異動。</p>`
        : `<ul class="path-list">${repository.changedPaths
            .map((changed) => {
              const isForbidden = forbiddenSet.has(changed);
              const isOutside = outsideSet.has(changed);
              const cls = isForbidden || isOutside ? "flag-fail" : "flag-pass";
              const tag = isForbidden
                ? "禁區攔截"
                : isOutside
                  ? "白名單外"
                  : "允許範圍";
              return `<li class="${cls}"><span class="mono break">${escapeHtml(changed)}</span><span class="path-tag">${tag}</span></li>`;
            })
            .join("")}</ul>`;

  return `<section class="section"><h2>Commit 追溯與異動路徑</h2><table class="kv-table"><tbody>${metaRows}</tbody></table><h3>異動檔案邊界檢查</h3>${pathItems}</section>`;
}

function renderEvidenceSection(
  artifacts: EvidenceArtifactObservation[] | null,
): string {
  if (artifacts === null) {
    return `<section class="section"><h2>證據雜湊核對</h2><p class="muted">本次未載入 evidence-manifest.yaml。</p></section>`;
  }
  const rows = artifacts
    .map((artifact) => {
      const matched =
        artifact.observedHash !== null &&
        artifact.observedHash === artifact.declaredHash;
      const hashTone =
        artifact.observedHash === null
          ? "warn"
          : matched
            ? "pass"
            : "fail";
      const hashLabel =
        artifact.observedHash === null
          ? "UNREAD"
          : matched
            ? "MATCH"
            : "MISMATCH";
      const observedCls =
        artifact.observedHash !== null && !matched
          ? "hash-line hash-mismatch"
          : "hash-line";
      return `<tr><td class="mono">${escapeHtml(artifact.id)}</td><td class="mono break">${escapeHtml(artifact.path)}</td><td class="mono">${escapeHtml(artifact.status ?? "n/a")}</td><td class="mono hash-cell"><div class="hash-state tone-${hashTone}">${hashLabel}</div><div class="hash-line">宣告：${escapeHtml(artifact.declaredHash)}</div><div class="${observedCls}">實測：${escapeHtml(artifact.observedHash ?? "未讀取")}</div></td></tr>`;
    })
    .join("");
  return `<section class="section"><h2>證據 SHA-256 核對（${artifacts.length} 項）</h2><table><thead><tr><th>證據 ID</th><th>檔案路徑</th><th>狀態</th><th>雜湊比對</th></tr></thead><tbody>${rows}</tbody></table></section>`;
}

const REPORT_CSS = [
  ":root{--bg:#FFFFFF;--surface:#F8FAFC;--tint:#F4F7FF;--ink:#0A1D4D;--muted:#5C729E;--line:#DCE6F7;--cobalt:#1E4BFF;--yellow:#FFF038;--pass:#0F766E;--fail:#E53224;--warn:#B45309;--sans:'Noto Sans TC','Microsoft JhengHei','PingFang TC',system-ui,sans-serif;--mono:ui-monospace,'Cascadia Mono',Consolas,monospace}",
  "*{box-sizing:border-box}",
  "body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);line-height:1.6;-webkit-font-smoothing:antialiased}",
  ".topbar{height:6px;background:var(--ink);display:flex}.topbar-mark{width:112px;background:var(--yellow)}",
  ".wrap{max-width:960px;margin:0 auto;padding:32px 24px 64px}",
  ".head{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:20px;padding-bottom:24px;border-bottom:1px solid var(--line)}",
  ".brand{font-family:var(--mono);font-size:12px;letter-spacing:.12em;color:var(--muted);margin:0 0 8px}",
  "h1{margin:0;font-size:30px;line-height:1.2;letter-spacing:-.02em}",
  ".verdict-box{display:flex;gap:24px;align-items:baseline;flex-wrap:wrap}",
  ".metric-label{font-size:12px;color:var(--muted);display:block;font-family:var(--mono)}",
  ".metric-val{font-family:var(--mono);font-variant-numeric:tabular-nums;font-size:22px;font-weight:700}",
  ".verdict-main{font-size:32px;letter-spacing:-.01em}",
  ".tone-pass{color:var(--pass)}.tone-fail{color:var(--fail)}.tone-warn{color:var(--warn)}.tone-neutral{color:var(--muted)}",
  ".gates{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));border-bottom:1px solid var(--line)}",
  ".gate{padding:18px 16px 18px 0}.gate+.gate{padding-left:16px;border-left:1px solid var(--line)}",
  ".gate-code{font-family:var(--mono);font-size:11px;color:var(--muted)}",
  ".gate-title{font-family:var(--mono);font-size:12px;font-weight:700;margin:4px 0 6px}",
  ".gate-state{font-family:var(--mono);font-size:18px;font-weight:700;margin-bottom:4px}",
  ".gate-detail{font-size:13px;color:var(--muted);word-break:break-word}",
  ".section{margin-top:36px}",
  "h2{margin:0 0 14px;font-size:18px;font-weight:700}",
  "h3{margin:20px 0 10px;font-size:14px;color:var(--muted);font-weight:700}",
  ".ok-note{margin:0;padding:14px 16px;background:var(--tint);color:var(--pass);font-weight:600}",
  ".muted{color:var(--muted);margin:0}",
  "table{width:100%;border-collapse:collapse;font-size:14px}",
  "th,td{text-align:left;padding:10px 12px 10px 0;border-bottom:1px solid var(--line);vertical-align:top}",
  "th{font-size:12px;color:var(--muted);font-weight:600}",
  ".kv-table th{width:180px}",
  ".mono{font-family:var(--mono);font-variant-numeric:tabular-nums;font-size:13px}",
  ".break{overflow-wrap:anywhere;word-break:break-word}",
  ".path-cell{overflow-wrap:anywhere}",
  ".code-tag{font-family:var(--mono);font-size:12px;font-weight:700;color:var(--fail)}",
  ".reason-zh{font-size:13px;color:var(--ink);margin-top:2px}",
  ".path-list{list-style:none;margin:0;padding:0}",
  ".path-list li{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;border-bottom:1px solid var(--line)}",
  ".path-tag{font-size:12px;font-weight:700;white-space:nowrap}",
  ".flag-pass .path-tag{color:var(--pass)}.flag-fail{color:var(--fail)}.flag-fail .path-tag{color:var(--fail)}",
  ".hash-cell{min-width:240px}.hash-state{font-weight:700;margin-bottom:4px}.hash-line{font-size:11px;color:var(--muted);overflow-wrap:anywhere}.hash-mismatch{color:var(--fail);font-weight:700}",
  ".seal{margin-top:40px;padding:18px 20px;background:var(--tint)}",
  ".seal-title{font-size:13px;font-weight:700;margin:0 0 6px}",
  ".seal-hash{margin:0 0 10px;font-family:var(--mono);font-size:13px;overflow-wrap:anywhere}",
  ".seal-note{margin:0;font-size:12px;color:var(--muted)}",
  "details{margin-top:24px}summary{cursor:pointer;font-size:13px;font-weight:700;color:var(--cobalt);padding:8px 0}",
  "pre{margin:10px 0 0;padding:16px;background:var(--surface);border-top:1px solid var(--line);font-family:var(--mono);font-size:12px;white-space:pre-wrap;overflow-wrap:anywhere}",
  "@media(max-width:768px){.wrap{padding:24px 16px 48px}.gates{grid-template-columns:repeat(2,minmax(0,1fr))}.gate{padding:14px 10px 14px 0}.gate+.gate{border-left:none;padding-left:0}.gate:nth-child(even){padding-left:12px;border-left:1px solid var(--line)}.gate:nth-child(n+3){border-top:1px solid var(--line)}.kv-table th{width:120px}th,td{padding:8px 8px 8px 0}}",
  "@media print{.topbar{print-color-adjust:exact;-webkit-print-color-adjust:exact}.wrap{padding:16px 0}}",
].join("");

export function renderApolloReportHtml(
  report: ReportRecord,
  reportJson: string,
  sha256Hex: string,
): string {
  const verify = report.results.verify;
  const validate = report.results.validate;
  const verifyTone = statusTone(verify.status);
  const validateTone = statusTone(validate.status);
  const gatesHtml = buildGateSummaries(report)
    .map(
      (gate) =>
        `<div class="gate"><div class="gate-code">${gate.code}</div><div class="gate-title">${gate.label}</div><div class="gate-state tone-${gate.tone}">${escapeHtml(gate.state)}</div><div class="gate-detail">${escapeHtml(gate.detail)}</div></div>`,
    )
    .join("");

  return [
    "<!doctype html>",
    '<html lang="zh-Hant">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta name="safe-build-report-json-sha256" content="${sha256Hex}">`,
    `<title>Safe Build Report · ${escapeHtml(verify.status)}</title>`,
    `<style>${REPORT_CSS}</style>`,
    "</head>",
    "<body>",
    '<div class="topbar"><div class="topbar-mark"></div></div>',
    '<main class="wrap">',
    '<header class="head">',
    '<div><p class="brand">SAFE BUILD KIT · OFFLINE VERIFICATION RECEIPT</p><h1>AI 交付邊界驗收簽核單</h1></div>',
    '<div class="verdict-box">',
    `<div><span class="metric-label">VERIFY</span><span class="metric-val verdict-main tone-${verifyTone}">${escapeHtml(verify.status)}</span></div>`,
    `<div><span class="metric-label">EXIT</span><span class="metric-val">${verify.exitCode}</span></div>`,
    `<div><span class="metric-label">VALIDATE</span><span class="metric-val tone-${validateTone}">${escapeHtml(validate.status)}</span></div>`,
    `<div><span class="metric-label">ISSUES</span><span class="metric-val">${verify.issues.length}</span></div>`,
    "</div>",
    "</header>",
    `<section class="gates" aria-label="四道邊界總覽">${gatesHtml}</section>`,
    renderIssuesSection(verify.issues),
    renderChangedPathsSection(report),
    renderEvidenceSection(report.trace.evidence.artifacts),
    `<section class="seal"><p class="seal-title">不可竄改完整性核對碼（report.json SHA-256）</p><p class="seal-hash">${sha256Hex}</p><p class="seal-note">本報告為純離線靜態頁，不含 JavaScript 與任何外部資源。PASS 僅證明指定 Commit 範圍、凍結契約與證據雜湊內部一致，不代跑測試亦不證明外部簽署者身分。</p></section>`,
    `<details><summary>檢視完整原始 report.json（與上方 SHA-256 位元完全對應）</summary><pre>${escapeHtml(reportJson)}</pre></details>`,
    "</main>",
    "</body>",
    "</html>\n",
  ].join("");
}
