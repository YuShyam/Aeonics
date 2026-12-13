# Aeonics — 讓 AI 幫你排程，但絕不碰原本的日曆 | The Safe Calendar Sandbox & ICS Engine for AI

[English](README.md) | **繁體中文**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

Aeonics 是架在原生行事曆與 AI Agent、外部工具之間的安全沙盒。整套系統直接跑在 Google Apps Script（GAS）與 Google Sheets 上，不用租伺服器，也不用額外架資料庫。

完整架構與欄位規格請看 [docs/SPEC.md](docs/SPEC.md)。

## 解決什麼問題？

直接把 Google Calendar 的 OAuth 權限交給 AI Agent，等同把整本歷史與未來行程的編輯、刪除權一起交出去。Aeonics 在中間擋了一層：

* **原始日曆絕對唯讀**：`appsscript.json` 直接鎖定 `calendar.readonly`。就算某本日曆共用給你完整修改權限，Google 伺服器也會在平台層擋掉所有寫入。你也可以把 Outlook、iCloud、Fastmail 的私有 HTTPS `.ics` 訂閱網址加進來一起聚合（後端已內建 SSRF 防護）。
* **四象限獨立時間窗口**：讀取與寫入的過去／未來天數各自獨立，分別為 `read_past_days`、`read_future_days`、`write_past_days`、`write_future_days`。每個欄位都支援 `0`（僅過去欄位可用）、`7`、`14`、`30`、`60`、`90`、`365` 或 `"all"`（`-1`，底層設 1095 天保護上限避免 GAS 執行逾時）。
* **可切換的虛擬行程修改模式**：
  * `direct_write`（預設）：因為所有寫入都在沙盒 `V` 進行、不碰原始日曆，預設讓 `contributor` 直接原地改寫或刪除虛擬行程，畫面乾淨不留一堆取消卡片（每次變更仍完整留存於 `Audit_Log`）。
  * `append_tombstone`（選配）：若團隊想在日曆上保留每次改期軌跡，可切換此模式把舊筆標成 `[已取消]`（`.ics` 標 `STATUS:CANCELLED`、Web UI 顯灰），且限定只有 `owner` 能刪除。
* **金鑰安全與即時撤銷**：金鑰為 256-bit 隨機字串，試算表內只存結合 Script Properties `pepper` 的 HMAC-SHA-512 雜湊，驗證採固定時間比對、支援失敗次數鎖定（429），在 Sheet 修改 `Access_Keys` 會立即清掉快取。

## 誰用什麼介面？

| 使用對象 | 協定／入口 | 權限與行為 | 目前進度 |
| :--- | :--- | :--- | :--- |
| **日曆軟體**（Rainlendar、手機日曆、Google 日曆） | `GET ?format=ics` | 唯讀 `.ics` 訂閱（RFC 5545 訂閱端只會發 `GET`，無法回寫） | 已完成（Phase 2） |
| **AI Agent 與腳本**（Claude、GPT、Gemini、n8n、MCP） | `POST` JSON API | 在允許的時間窗口內讀取與新增／改期虛擬行程 | 已完成（Phase 2） |
| **人類操作** | Web UI（`HtmlService`） | FullCalendar v6 小型 Google 日曆介面，支援拖曳改期與管理設定 | 已完成（Phase 3） |
| **人類操作（手機即時雙向編修）** | 選配 Z 日曆雙向同步（`CalendarApp`） | 把虛擬行程 `V` 雙向同步至專屬／多人共用 Google 副日曆 `Z` | 已完成（選配） |

> **為什麼需要選配 Z 日曆雙向同步（`A + B + C -> V <-> Z`）？** Google 官方抓取外部 `.ics` 網址有 12～24 小時的延遲，Rainlendar 則可調成每 15 分鐘更新。如果你想跟團隊夥伴在各自手機 Google Calendar App 即時查看、改時間、刪掉或補進新行程，同時每個人又擁有獨立的 `contributor` AI Agent 金鑰，只要開啟雙向同步模式（維持兩份設定檔安全策略：想開通 Z 才改用 `appsscript.mirror.json` 的 `calendar` 權限），Aeonics 會透過**隨需拉取比對（Pull-Diff）**把 `Z` 上的異動同步回 `V`（不綁定限本人日曆的 `onEventUpdated` 觸發器，所以**完全支援多人共用副日曆**），讀取 `A+B+C` 時也會自動跳過 `Z` 不重複抓回。

```
[唯讀來源日曆群]
  A：個人 Google 主日曆 / 共用日曆（calendar.readonly）
  B：外部 HTTPS .ics（Outlook / iCloud / 公司行事曆）
  C：節慶 / 團隊共用日曆
          │  唯讀聚合 + 四象限時間窗口過濾（自動排除 Z 同步日曆防重複）
          ▼
[V：Aeonics 虛擬日曆層（Google Sheet：Virtual_Events）] ◄── 多人 AI Agent (各自金鑰) & Web UI
          │
          ├──► .ics 訂閱網址（GET ?format=ics&key=...）──► Rainlendar / Apple / Thunderbird
          │
          └──► [選配雙向同步] ◄──► Z：專屬或多人共用 Google 副日曆（原生 CalendarApp API）
                 （需 appsscript.mirror.json）  手機直接編修／新增／刪除可同步回 V，原日曆零異動
```

```mermaid
flowchart LR
    A["A/B/C 原始日曆群<br/>(Google + HTTPS .ics 唯讀)"] -->|唯讀聚合| V["V: Virtual_Events<br/>(Google Sheet 安全沙盒)"]
    AI["多人 AI Agent（各自金鑰）"] -->|POST JSON + 金鑰| V
    UI["Web UI (FullCalendar v6)"] <-->|檢視 / 拖曳改期| V
    V -->|.ics 唯讀訂閱| ICS["Rainlendar / 日曆軟體"]
    V <-->|"選配雙向同步<br/>(Pull-Diff 原生 CalendarApp，支援多人共用)"| Z["Z: 專屬／共用 Google 副日曆<br/>(讀取來源時自動略過)"]
```

## 專案目錄結構

```text
Aeonics/
├── .github/
│   └── FUNDING.yml               # GitHub Sponsors / Ko-fi 設定
├── dist-gas/                     # 免拆檔、貼上就能部署的懶人包
│   ├── Aeonics_AllInOne.gs       # 貼進 Code.gs
│   ├── WebUI.html                # 貼進 WebUI.html
│   ├── appsscript.json           # 預設鎖定 calendar.readonly 最小權限設定
│   └── appsscript.mirror.json    # 選配 Z 日曆雙向同步專用權限（calendar scope）
├── docs/
│   └── SPEC.md                   # 系統規格說明書
├── proxy/
│   └── cloudflare-worker-proxy.js # 選配：無狀態 Bearer 轉 JSON Body 代理（Cloudflare Worker 範本）
├── scripts/
│   └── bundle-gas.js             # 由 src/ 產生單檔懶人包的打包腳本
├── src/                          # 模組化原始碼（適合 clasp push）
│   ├── appsscript.json           # 鎖定 calendar.readonly 最小權限
│   ├── Constants.js              # 工作表表頭、角色、四象限邊界、公式注入消毒
│   ├── CacheHelper.js            # CacheService JSON 封裝（含 95 KB 上限保護）
│   ├── LockHelper.js             # ScriptLock 原子鎖定封裝
│   ├── StorageInit.js            # 初始化 5 張表、生成 pepper、安裝 onEdit 觸發器
│   ├── ConfigService.js          # System_Config 讀寫、窗口檢核與 SSRF 防護
│   ├── AuditService.js           # Audit_Log 同步落盤與敏感字元遮罩
│   ├── AuthService.js            # 256-bit 金鑰生成、HMAC-SHA-512、固定時間比對
│   ├── CalendarSourceService.js  # Google Calendar 與外部 HTTPS .ics 唯讀聚合（自動跳過 Z 日曆）
│   ├── MirrorService.js          # 選配 V <-> Z 雙向同步引擎（Pull-Diff + Fail-Soft）
│   ├── EventEngine.js            # 時間窗口、重複攔截、Overbooking、改期／直改引擎
│   ├── ArchiverService.js        # Phase 4 每日過期歸檔與 Audit_Log 筆數輪替
│   ├── IcsBuilder.js             # RFC 5545 .ics 產生器（STATUS:CANCELLED / 折行 / 跳脫）
│   ├── GatewayApi.js             # Web App 入口（doGet / doPost）
│   ├── SetupHelper.js            # init()、每日歸檔排程與一鍵產 AI 指令／列出日曆工具
│   ├── WebAppController.js       # Web UI 後端 RPC 與首次開通精靈
│   └── WebUI.html                # FullCalendar v6 前端介面（開通精靈、日曆與 Owner 控制台）
├── tests/
│   ├── gasMock.js                # 本地 Node.js GAS 服務模擬層
│   ├── phase1.test.js            # Phase 1 資料層與資安測試
│   ├── phase2.test.js            # Phase 2 引擎、聚合、ICS 與 RBAC API 測試
│   ├── phase3.test.js            # Phase 3 Web UI RPC 與 XSS/CSRF 資安測試
│   └── phase4.test.js            # Phase 4 Z 日曆雙向同步、Fail-Soft 與每日歸檔輪替測試
├── LICENSE                       # GNU AGPL-3.0
├── .clasp.json.example
└── .gitignore
```

## 新手上路：只貼 2 個檔案，3 步驟完成

### 步驟 1：貼上 2 個檔案並執行 `init`
1. 建立一份新的 Google Sheet，點上方選單「擴充功能 → Apps Script」。
2. 把 [dist-gas/Aeonics_AllInOne.gs](dist-gas/Aeonics_AllInOne.gs) 全選貼進 `Code.gs`。
3. 點左側「檔案 ＋ → HTML」，命名 **`WebUI`**，貼進 [dist-gas/WebUI.html](dist-gas/WebUI.html)。
4. （建議）到「專案設定 → 勾選在編輯器中顯示『appsscript.json』資訊清單檔案」，貼入 [dist-gas/appsscript.json](dist-gas/appsscript.json) 把 Google 日曆鎖成唯讀權限。
5. 上方工具列選 `init` 按 **「執行」**，自動建好 5 張分頁、Pepper 與 `onEdit` 觸發器。

*(若熟悉 `clasp`，也可複製 `.clasp.json.example` 成 `.clasp.json` 直接從 `src/` 執行 `clasp push`，再執行一次 `init`。)*

### 步驟 2：部署成 Web App
1. 點右上角「部署 → 新增部署作業 → 網頁應用程式」。
2. 執行身分選「我」，存取權限選「所有人」。
3. 從「部署 → 管理部署作業」複製永久網址（`https://script.google.com/macros/s/<DEPLOY_ID>/exec`）。
   * 注意：不要在瀏覽器點開後去複製網址列的 `script.googleusercontent.com/macros/echo?...`，那是會過期的暫時網址。

### 步驟 3：打開網頁，一鍵完成開通
直接用瀏覽器打開這串 `/exec` 網址。因為還沒建立過任何金鑰，系統會自動顯示 **「Aeonics 快速開通精靈」**：
1. 勾選你要聚合的 Google 日曆（有 Outlook / iCloud 的 HTTPS `.ics` 網址也能一併貼進去）。
2. 按 **「一鍵完成開通」**，系統會自動產生三把金鑰，並直接在畫面上提供 3 組一鍵複製卡片：
   * **`.ics` 訂閱網址**：貼進 Rainlendar 或手機日曆。
   * **AI Agent 接入指令**：整段複製直接貼給 Claude、ChatGPT、Gemini 或 n8n 即可開始對接。
   * **Owner 登入金鑰**：之後打開這頁登入管理用。
3. 按下「直接進入我的 Aeonics 日曆」即可開始使用（開通精靈完成後會自動永久鎖定，不會再暴露給外人）。之後在 Owner 設定面板也可設定金鑰有效期限，並隨時複製 `.ics` 訂閱網址或 AI Agent 指令範本（也可在 GAS 編輯器執行 `showAiPromptTemplate` 印出）。

*(如果只是想手動在試算表 `System_Config` 填外部日曆，Google 日曆請用「日曆 ID」，Outlook / iCloud 等跨平台才用「非公開網址 ics」。)*

## API 呼叫範例（給 AI Agent 與自動化腳本）

人類日常不需要自己手打 JSON——底下的 `POST` 範例是給 Claude、GPT、n8n 或其他腳本呼叫用的（人直接操作日曆會走 Phase 3 的 FullCalendar 網頁介面）。

**訂閱 `.ics`（Rainlendar / 手機原生行事曆）：**

```text
GET https://script.google.com/macros/s/<DEPLOY_ID>/exec?format=ics&key=<readonly_key>
```

**AI Agent 新增行程（`POST` JSON Body）：**

```json
{
  "key": "vcg_ct_...",
  "action": "create_event",
  "payload": {
    "title": "與設計師對焦",
    "start_iso": "2026-12-15T14:00:00+08:00",
    "end_iso": "2026-12-15T15:00:00+08:00"
  }
}
```

**AI Agent 調整行程（依 `mutation_mode` 決定留存 `[已取消]` 或原地修改）：**

```json
{
  "key": "vcg_ct_...",
  "action": "reschedule_event",
  "payload": {
    "event_id": "vevt_20261213_ab12cd34",
    "start_iso": "2026-12-16T10:00:00+08:00",
    "end_iso": "2026-12-16T11:00:00+08:00"
  }
}
```

> 提醒：GAS 的 `ContentService` 永遠只會回 HTTP `200`，且會先回一次 `302` 轉導；另外 Google 要求 `POST` 必須帶明確 `Content-Length`（不可用無長度的 pipe 直送，否則會回 `411 Length Required`）。呼叫端請開啟跟隨轉導（例如 `curl -L`），並以回傳 JSON 內的 `ok` 與 `status` 判斷結果。

### 外部平台安全保存區整合（Muse / Make / Zapier 等無法在 JSON Body 換入密鑰的平台）

部分 AI 平台只允許把安全保存區的密鑰注入 **HTTP Header（`Authorization: Bearer`）** 或 **URL Query（`?key=`）**，無法改寫 JSON Body。Aeonics 同時提供兩種支援：
1. **免外掛零伺服器（`allow_post_query_key`）**：預設為 `false`；在 Owner 設定面板開啟後，`POST .../exec?key=<contributor_key>` 即可直接運作。基於安全保護，即使開啟也永遠拒絕 `owner` 金鑰透過 URL Query 傳入（`403 OWNER_KEY_IN_QUERY_FORBIDDEN`）。
2. **標準 Bearer 轉發代理（[proxy/cloudflare-worker-proxy.js](proxy/cloudflare-worker-proxy.js)）**：提供無狀態 Cloudflare Worker 範本（設定 `AEONICS_GAS_URL` 環境變數即可），可讓支援 Bearer Header 的平台連金鑰都不用放進網址。

## 本地測試

只需 Node.js，使用內建 `node:test`，不需安裝任何外部套件：

```powershell
node --test tests/phase1.test.js tests/phase2.test.js tests/phase3.test.js tests/phase4.test.js
```

## 開發路線圖

* [x] **Phase 1**：試算表結構、`System_Config`、同步 `Audit_Log`、HMAC-SHA-512 + Pepper 驗證、`onEdit` 即時清快取。
* [x] **Phase 2**：四象限時間窗口、可切換留痕／直改模式、跨平台唯讀聚合、`.ics` 訂閱出口、JSON API。
* [x] **Phase 3**：FullCalendar v6 Web UI（樂觀更新、拖曳改期、Owner 設定面板）。
* [x] **Phase 4**：每日過期歸檔排程（`ArchiverService`）、`Audit_Log` 按筆數輪替、舊表第 12 欄自動補齊。
* [x] **選配 Z 日曆雙向同步（`V <-> Z`）**：透過 `MirrorService` 隨需拉取比對 + `appsscript.mirror.json` 把 `Virtual_Events`（`V`）與專屬／多人共用 Google 副日曆（`Z`）雙向同步，手機編修與多人協作即時回寫 `V`，同時保留原日曆 `A/B/C` 唯讀（未來自架 OCI 託管版將再評估支援原生 CalDAV 雙向同步）。

## 授權與贊助

* **開源授權**：採用 [GNU AGPL-3.0](LICENSE)。個人或開發者自部署完全免費；若修改後對外提供線上託管服務，需同樣以 AGPL-3.0 開源。
* **商業授權**：有閉源整合或企業商用需求，歡迎透過 GitHub 聯繫。
* **贊助支持**：如果 Aeonics 幫你守住了行事曆安全，歡迎點選頁面頂端的 **Sponsor** 請我喝杯咖啡。
