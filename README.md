# Safe Build Kit

交件當下的唯讀資安守門員：核對這筆 AI PR 動了哪些檔、有沒有偷碰 `.env` 或 `production/`、證據檔的 SHA-256 對不對得上，並吐出純離線零 JS 簽核報告與 `KR-01` 互動讀卡機。

> Deterministic delivery-boundary & SHA-256 evidence verifier for AI coding agents — catches forbidden path edits (`.env`, `production/`) and tampered artifacts with no LLM runtime or network calls.

**先講清楚：** 如果你要幫 AI 寫規格、拆任務、跑多輪對話開發，直接用 Spec Kit 或 OpenSpec，這頁可以關掉。Safe Build Kit 不跑模型、不代跑測試（`allowedCommands` 只當資料檢核、永不執行），只管交件最後那道確定性驗收。

---

## 直接看介面：`KR-01` 離線讀卡機

用瀏覽器雙擊 [`ui/index.html`](./ui/index.html)（單檔離線、零外連）：

- 內建 3 張本機 CLI 實跑產出的交付卡（合規 `PASS`／偷改 `.env` `FAIL`／竄改證據雜湊 `FAIL`），插拔切換看 4 道儀表逐項判定。
- 右欄可直接改 `policy.yaml` 即時試算路徑邊界並下載，或把你用 CLI 跑出的 `report.json` 拖進畫面檢視。

## 終端機實跑 3 情境紅綠燈

需要 Node.js 24 LTS 與 Git：

```powershell
npm ci
npm run demo
```

會在暫存目錄自動建乾淨 Git 倉，用 `safe-build init` 建契約並連跑 3 個情境（各自產生 `report.json` 與零 JS 簽核單 `report.html`）：

1. `01-compliant-pass` → `PASS`（exit `0`）
2. `02-forbidden-env-fail` → `FAIL`（exit `1`，攔截 `.env` 禁區與白名單越界）
3. `03-tampered-evidence-fail` → `FAIL`（exit `1`，攔截 `ARTIFACT_HASH_MISMATCH`）

---

## 套到自己的專案

### 1. 產生契約與自訂路徑邊界

```powershell
node .\dist\cli.js init .\.safe-build --profile personal     # 或 --profile controlled
node .\dist\cli.js validate .\.safe-build
```

`init` 預設防覆蓋（目錄已有契約檔時回傳 `OPERATIONAL_ERROR` / exit `2`）。改規則只要編輯 `.safe-build/policy.yaml`（以 `/` 結尾為目錄前綴，其餘為精確路徑）：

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

### 2. 產出不可竄改簽核報告

```powershell
node .\dist\cli.js report .\.safe-build `
  --repo . `
  --base <base-commit-sha> `
  --head <head-commit-sha> `
  --evidence <evidence-dir> `
  --out .\.safe-build-report
```

輸出目錄固定只有 `report.json` 與 `report.html`（內嵌 `report.json` 位元 SHA-256）。退出碼：`0` = `PASS`、`1` = `FAIL`、`2` = `OPERATIONAL_ERROR`、`3` = `BLOCKED`。  
`PASS` 只證明指定的 Commit 範圍、凍結契約與證據雜湊彼此對得上，不替代真實 CI 執行或人工授權。

### 3. GitHub Action 接法

`action.yml` 直接執行預建 bundle，PR 執行期不安裝 npm 套件。正式門禁請 pin 40 字元 Commit SHA，並從受保護分支取得 Build Pack：

```yaml
permissions:
  contents: read

steps:
  - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
    with:
      ref: ${{ github.event.pull_request.head.sha }}
      fetch-depth: 0
      persist-credentials: false

  - uses: Feyker5642/safe-build-kit@<full-40-char-commit-sha>
    with:
      build-pack: ${{ runner.temp }}/trusted-build-pack
      repository: ${{ github.workspace }}
      base: ${{ github.event.pull_request.base.sha }}
      head: ${{ github.event.pull_request.head.sha }}
      evidence: ${{ runner.temp }}/evidence
```

---

## 測試

```powershell
npm test
```

[MIT License](./LICENSE)
