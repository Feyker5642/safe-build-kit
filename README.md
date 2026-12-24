# Safe Build Kit

**AI Coding Agent 交付路徑與資安邊界驗收器** — 專抓 PR 偷改 `.env`／`production/`、白名單越界與測試證據 SHA-256 遭竄改，輸出純離線、零 JS 簽核報告與 `KR-01` 互動讀卡機。

> A lightweight, deterministic delivery-boundary verifier for AI coding agents — catching forbidden path edits (`.env`, `production/`), allowlist escapes, and tampered SHA-256 evidence with zero LLM runtime or cloud dependency.

## 60 秒看懂：為什麼不用大框架，只留資安邊界守門員？

市面上的 Spec 開發框架重心在「開工前寫規格、跑多階段 AI 對話」；**Safe Build Kit** 專注在最後一哩路——**交件當下，用確定性程式核對 Git Commit 差異與證據雜湊**，完全不碰模型、不代跑 Agent、不要求導入整套開發儀式：

| 工具 | 核心強項 | 導入重量 | 誰管「交件後偷改 `.env` / 偽造測試證據」？ |
| --- | --- | --- | --- |
| `github/spec-kit`（15 萬+ 星） | 完整 SDD 四階段治理（Specify → Plan → Tasks → Implement） | 重（整套憲法、指令腳本與流程改造） | 偏重寫規格與任務拆解，非純 Git+SHA-256 唯讀簽核門禁 |
| `Fission-AI/OpenSpec` | 輕量 Delta 規格與多 AI 工具斜線指令整合 | 中（跨工具 Skills 與變更資料夾） | 重點在變更提案與實作對齊，不驗證證據檔位元雜湊 |
| `open-policy-agent/conftest` | 用 Rego 檢查設定檔（K8s / Terraform / YAML） | 中（需撰寫與維護 Rego 策略） | 需另組 Git 路徑比對與證據雜湊綁定流程 |
| **Safe Build Kit** | **4 份精簡 YAML ＋ 確定性 CLI ＋ 離線簽核 HTML ＋ KR-01 讀卡機** | **極輕（Node 24 + Git，零 API Key、零外部 CDN）** | **原生硬性攔截（`exit 0 / 1 / 2 / 3`）與不可竄改報告雜湊** |

### 故意不做什麼（Non-Goals）

- **不執行 AI Agent、不呼叫 LLM、不附帶模型 API Key**（完全離線零費用）。
- **不代跑測試或建置命令**（`policy.allowedCommands` 只當資料驗證，永不執行，杜絕指令注入）。
- **不建置雲端平台、資料庫、登入系統或自動部署流程**。
- **不假裝 `PASS` 等於絕對安全**：`PASS` 只證明「指定 base..head Commit 範圍、凍結契約與證據檔案 SHA-256」內部完全一致，不替代真實 CI 執行或人工授權。

---

## 30 秒免安裝體驗：`KR-01` 離線互動讀卡機

直接用瀏覽器雙擊開啟本專案內的 [`ui/index.html`](ui/index.html)（純單檔離線、零外部 CDN、零上傳）：

1. 內建 3 張由本機 CLI 真實產出的交付情境卡，點選即可體驗實體插卡與 4 道電子儀表逐項掃描：
   - **① 合規交付（`PASS` / exit `0`）**：只改 `src/`、`tests/`，3 份證據 SHA-256 全數吻合。
   - **② 偷改 `.env` 越界（`FAIL` / exit `1`）**：同時觸發 `FORBIDDEN_PATH_CHANGED` 與 `PATH_OUTSIDE_ALLOWLIST`。
   - **③ 證據雜湊被竄改（`FAIL` / exit `1`）**：簽核後竄改測試紀錄，直接亮紅燈 `ARTIFACT_HASH_MISMATCH`。
2. 右欄提供**可編輯 `policy.yaml` 預覽**，改寫 `allowedPaths`／`forbiddenPaths` 即時試算路徑邊界並可一鍵下載。
3. **直接拖放或點右上「載入 report.json ↗」**，可即時檢視你自己用 CLI 跑出的任何真實 `report.json`。

---

## 1 分鐘在終端機跑通 3 情境紅綠燈 Demo

需求環境：Node.js 24 LTS、Git。

```powershell
npm ci
npm run demo
```

`npm run demo`（執行 [`scripts/run-security-demo.mjs`](scripts/run-security-demo.mjs)）會在系統暫存目錄自動建立乾淨 Git 測試倉，先用 `safe-build init` 建出契約，再依序實跑 3 個情境並各自產生 `report.json` 與純離線無 JS 的 `report.html`：

1. `01-compliant-pass` → **`PASS`**（exit code `0`）
2. `02-forbidden-env-fail` → **`FAIL`**（exit code `1`，攔截 `.env` 禁區與白名單越界）
3. `03-tampered-evidence-fail` → **`FAIL`**（exit code `1`，攔截 `ARTIFACT_HASH_MISMATCH`）

終端機輸出的 JSON 會列出 3 份 `reportHtml` 完整路徑，可直接用瀏覽器開啟簽核單，或把 `reportJson` 拖進 [`ui/index.html`](ui/index.html) 檢視。

---

## 1 秒初始化與自訂規則（單檔改邊界）

### 1. 用 `init` 建立可直接編輯的 Build Pack

```powershell
# 個人／小團隊專案（預設 profile: personal）
node .\dist\cli.js init .\.safe-build --profile personal

# 受控專案（強制要求 isolation_evidence 與 human_acceptance）
node .\dist\cli.js init .\.safe-build --profile controlled

# 驗證契約格式與交叉規則（預期輸出 PASS / exit 0）
node .\dist\cli.js validate .\.safe-build
```

> `init` 採防覆蓋設計（fail closed）：若目標目錄已存在任一份契約檔，會直接回傳 `OPERATIONAL_ERROR`（exit `2`），絕不覆蓋既有設定。

### 2. 30 秒改成自己專案的規則

只要編輯 `.safe-build/policy.yaml` 的路徑清單（不支援 glob，以 `/` 結尾代表目錄前綴，其餘為精確相對路徑）：

```yaml
allowedPaths:
  - "src/billing/"
  - "tests/billing/"
forbiddenPaths:
  - ".env"
  - ".env.local"
  - "production/"
  - "secrets/"
```

### 3. 驗證交付並產出不可竄改簽核報告

```powershell
node .\dist\cli.js report .\.safe-build `
  --repo . `
  --base <base-commit-sha> `
  --head <head-commit-sha> `
  --evidence <evidence-dir> `
  --out .\.safe-build-report
```

產出目錄固定只包含兩檔：
- `report.json`：確定性機器可讀結果與完整 Commit／雜湊追溯紀錄。
- `report.html`：阿波羅工程簽核單（純離線、零 JavaScript、零外部資源，內嵌 `report.json` 精確位元 SHA-256）。

退出碼語意固定不變：`0` = `PASS`、`1` = `FAIL`、`2` = `OPERATIONAL_ERROR`、`3` = `BLOCKED`。

---

## GitHub Action 最小接法（唯讀 PR 門禁）

`action.yml` 使用預建的 `action-dist/index.js`，PR 執行期不安裝 npm 套件、不連外部 registry。正式門禁請務必 pin 完整 40 字元 Commit SHA，且 Build Pack 須取自受保護分支或 base commit：

```yaml
permissions:
  contents: read

steps:
  - name: Checkout pull request head and base objects
    uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
    with:
      ref: ${{ github.event.pull_request.head.sha }}
      fetch-depth: 0
      persist-credentials: false

  # 既有 CI 需先產出 Evidence Package；Safe Build 不代跑 tests / build。
  - name: Verify AI delivery boundary & evidence hashes
    uses: Feyker5642/safe-build-kit@<full-40-char-commit-sha>
    with:
      build-pack: ${{ runner.temp }}/trusted-build-pack
      repository: ${{ github.workspace }}
      base: ${{ github.event.pull_request.base.sha }}
      head: ${{ github.event.pull_request.head.sha }}
      evidence: ${{ runner.temp }}/evidence
```

---

## 測試與專案結構

執行完整測試套件（建置 CLI、打包 Action bundle、跑完既有 115 條核心測試＋`init` 與 3 情境安全 Demo 測試）：

```powershell
npm test
```

- `ui/index.html`：純離線 `KR-01` AI 交付驗收讀卡機（支援內建 3 情境切換、`policy.yaml` 即時試算、拖放真實 `report.json`）。
- `src/init.ts`、`src/validate.ts`、`src/verify.ts`、`src/report.ts`、`src/report-html.ts`、`src/github-action.ts`、`src/cli.ts`：確定性驗證與簽核報告核心。
- `scripts/run-security-demo.mjs`：一鍵建立乾淨 Git 倉實跑 3 情境 Demo。
- `schemas/`：5 份 JSON Schema 2020-12 嚴格契約定義。
- `tests/`：涵蓋契約驗證、路徑逃逸、symlink、雜湊竄改、Action 隔離、CLI `init` 與 3 情境 Demo 的完整自動化測試。

## 授權

本專案採用 [MIT License](LICENSE)。
